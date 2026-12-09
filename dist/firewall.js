(() => {
  'use strict';
  const core = globalThis.RelayImpact;
  const recordsVersion = record => JSON.stringify(record.fields);
  const settle = new Set(['paid', 'settled', 'cleared', 'completed']);
  const queue = new Set(['scheduled', 'pending', 'queued', 'approved for payment']);
  const contradictory = new Set(['invoice-math', 'invoice-line-total', 'excess-billed', 'cumulative-billed', 'quote-po', 'quote-variance',
    'receipt-billing-gap', 'receipt-over-order', 'paid-excess', 'pending-excess', 'payment-currency', 'spec-quote']);
  const risky = new Set(['invoice-repeat', 'invoice-lines-incomplete', 'receipt-data', 'copy-proof-conflict', 'spec-packaging', 'spec-listing']);
  const rank = ['Contradictory', 'Potential risk', 'Incomplete', 'Human review', 'Verified'];

  function evaluate(file, id, supplied) {
    const invoice = file.records.find(record => record.id === id && record.type === 'invoice');
    if (!invoice) throw new Error('Choose an invoice from the business records.');
    const f = invoice.fields;
    const assessment = supplied ?? core.assess(file.records, file.events, file.decisions, file.reviewHistory);
    const checks = [];
    const evidenceIds = new Set([id]);
    const add = (name, state, evidence, action, records = []) => {
      const ids = [...new Set(records.filter(Boolean).map(item => typeof item === 'string' ? item : item.id))];
      ids.forEach(key => evidenceIds.add(key));
      const check = { name, state, evidence: Array.isArray(evidence) ? evidence : [evidence], action, ids };
      checks.push(check);
      return check;
    };
    const details = core.invoiceDetails(invoice);
    const seller = core.supplierKey(f.supplier);
    const currency = core.declaredCurrency(f), total = core.amount(f.total), subtotal = core.amount(f.subtotal), tax = core.amount(f.tax);
    if (!details.expanded && (!core.ref(f.orderId) || !core.ref(f.sku) || !core.integer(f.quantity) || !seller || core.date(f.date) === null)) {
      add('Invoice references', 'Incomplete', 'A readable invoice date, purchase order, SKU, supplier, and positive whole-unit quantity are needed.',
        'Enter the missing fields from the original invoice.', [invoice]);
    }
    else if (!seller || core.date(f.date) === null) add('Invoice references', 'Incomplete', 'A readable invoice date and supplier are needed.',
      'Enter the missing fields from the original invoice.', [invoice]);
    if (!currency || total === null || subtotal === null || tax === null || total < 0 || subtotal < 0 || tax < 0 || !Number.isSafeInteger(subtotal + tax)) {
      add('Invoice totals', 'Incomplete', 'A stated currency, subtotal, tax and total are needed for an exact check.',
        'Enter the printed amounts and currency. Use zero when the invoice explicitly records zero tax.', [invoice]);
    } else if (total === subtotal + tax) {
      add('Invoice totals', 'Verified', 'Subtotal and tax reconcile exactly with the invoice total.', '', [invoice]);
    }

    if (details.expanded && details.rows.length && details.subtotal === subtotal && subtotal !== null && currency) {
      add('Line subtotal reconciliation', 'Verified', `All ${details.rows.length} line subtotals add up to the printed subtotal.`, '', [invoice]);
    }
    const lineChecks = details.rows.map(row => {
      const lineAdd = details.expanded ? (name, ...args) => add(`Line ${row.lineNumber} · ${row.fields.sku} · ${name}`, ...args) : add;
      return checkLine(file, row, assessment, currency, lineAdd);
    });
    const purchaseOrders = new Set(details.rows.map(row => core.ref(row.fields.orderId)).filter(Boolean));
    checkFreight(file, lineChecks, add);
    const seenPayments = file.records.filter(record => record.type === 'payment' && core.ref(record.fields.invoiceId) === core.ref(f.invoiceId) &&
      (!core.supplierKey(record.fields.supplier) || core.supplierKey(record.fields.supplier) === seller) &&
      (settle.has(core.normalize(record.fields.status)) || queue.has(core.normalize(record.fields.status))));
    if (seenPayments.length) {
      add('Prior payments', 'Human review', seenPayments.map(record => `${record.label} · ${record.fields.status} · ${record.fields.amount || 'Amount missing'}.`),
        'Reconcile the bank and payment queue before approving another invoice entry.', seenPayments);
    } else {
      add('Prior payments', 'Verified', 'No settled or scheduled payment with this supplier and invoice reference is recorded.', '');
    }
    const related = new Set([invoice.id, ...lineChecks.flatMap(item => [item.order?.id, item.latest?.id])]);
    for (const issue of assessment.issues) {
      if (issue.kind === 'receipt-billing-gap' && lineChecks.some(item => item.order && issue.ids.includes(item.order.id) &&
          item.receipt?.coverage?.get(id)?.uncovered === 0 && item.receipt.receiptIds.some(key => issue.ids.includes(key)))) continue;
      if (issue.ids.includes(invoice.id) || (['spec-quote', 'spec-packaging', 'spec-listing', 'copy-proof-conflict', 'receipt-over-order', 'receipt-rejected', 'receipt-data'].includes(issue.kind) &&
          issue.ids.some(key => related.has(key)) && (!issue.kind.startsWith('receipt-') || issue.kind === 'receipt-over-order' || lineChecks.some(item => issue.ids.some(key => item.receipt?.receiptIds.includes(key)))))) {
        if (contradictory.has(issue.kind) || risky.has(issue.kind)) {
          add(issue.title, contradictory.has(issue.kind) ? 'Contradictory' : 'Potential risk', issue.evidence, issue.action, issue.ids);
        }
      }
    }
    const promises = (globalThis.RelayCommitments?.build(file) ?? []).filter(item => seller && purchaseOrders.size &&
      core.supplierKey(item.supplier) === seller && purchaseOrders.has(core.ref(item.orderId)) && ['Discount', 'Delivery waiver'].includes(item.kind) &&
      !['Fulfilled', 'Cancelled', 'Superseded'].includes(item.status) &&
      (!item.messageDate || core.date(f.date) >= core.date(item.messageDate)));
    for (const promise of promises) {
      add('Unverified supplier commitment', 'Potential risk', [promise.summary, `Recorded evidence “${promise.quote}”.`],
        'Check the promised adjustment against this invoice and record the outcome under Commitments before approval.', []);
    }
    const recordedPolicy = (file.invoicePolicyHistory ?? (file.invoicePolicy ? [file.invoicePolicy] : [])).filter(rule =>
      core.date(f.date) !== null && core.date(rule.effective) <= core.date(f.date)).at(-1);
    let checkpoint;
    if (recordedPolicy && triggers(f, recordedPolicy)) {
      checkpoint = add('Company approval threshold', 'Human review', `The invoice exceeds the ${core.money(recordedPolicy.cents, currency)} approval threshold.`,
        `Record prior sign-off from ${recordedPolicy.manager} before approving.`, [invoice]);
    }
    const ids = [...evidenceIds];
    const quoteApprovals = details.expanded ? lineChecks.map(item => item.latest && file.quoteApprovals[item.latest.id])
      : (lineChecks[0]?.latest ? file.quoteApprovals[lineChecks[0].latest.id] : null);
    const base = JSON.stringify([checks, file.records.filter(record => evidenceIds.has(record.id))
      .map(record => [record.id, record.revision, record.fields]).sort((a, b) => a[0].localeCompare(b[0])),
      quoteApprovals, recordedPolicy ?? null, promises.map(item => [item.id, item.revision, item.savedStatus])]);
    const signoff = checkpoint ? (file.invoiceManagerReviews ?? []).find(item => item.id === id && item.signature === base) : undefined;
    if (signoff) {
      checkpoint.state = 'Verified';
      checkpoint.evidence.push(`Recorded sign-off by ${signoff.author}.`);
      checkpoint.action = '';
    }
    const signature = JSON.stringify([base, signoff?.at ?? '']);
    checks.sort((a, b) => rank.indexOf(a.state) - rank.indexOf(b.state));
    const state = checks[0]?.state ?? 'Incomplete';
    const reviews = (file.invoiceReviews ?? []).filter(review => review.id === id);
    return { invoice, rows: details.rows, expanded: details.expanded, orders: [...new Set(lineChecks.map(item => item.order).filter(Boolean))], checks, ids, signature, state, reviews, signoff, needsManager: Boolean(checkpoint && !signoff), manager: recordedPolicy?.manager, base,
      approval: reviews.find(review => review.signature === signature && review.status === 'Approved') };
  }

  function checkLine(file, invoice, assessment, currency, add) {
    const f = invoice.fields;
    const po = core.ref(f.orderId), sku = core.ref(f.sku), seller = core.supplierKey(f.supplier);
    const quantity = core.integer(f.quantity);
    const orders = file.records.filter(item => item.type === 'order' && po && core.ref(item.fields.orderId) === po);
    const lines = sku ? orders.filter(item => core.ref(item.fields.sku) === sku) : [];
    const order = lines.length === 1 ? lines[0] : null;
    const orderQuantity = core.integer(order?.fields.quantity);
    const subtotal = core.amount(f.subtotal);
    if (!order || orderQuantity === null || orderQuantity < 1) {
      const wrongSku = sku && orders.length && !lines.length && orders.every(row => core.ref(row.fields.sku));
      add('Customer order', wrongSku ? 'Contradictory' : 'Incomplete', wrongSku ? `SKU ${f.sku} is absent from purchase order ${f.orderId}.`
        : 'There is no unique saved order line with a checkable quantity.', 'Check the purchase order, SKU and latest quantity.', orders);
    } else if (!globalThis.RelaySourcing.active(order)) {
      add('Customer order', 'Human review', `Order ${order.label} is marked ${order.fields.status}.`, 'Confirm that this invoice is still expected for the order.', [order]);
    } else if (quantity > 0 && quantity <= orderQuantity) {
      add('Customer order', 'Verified', `Order ${order.label} lists ${orderQuantity} units of ${f.sku}. The invoice lists ${quantity}.`, '', [order]);
    }

    const quotes = file.records.filter(item => item.type === 'quote' && po && sku && seller && core.ref(item.fields.orderId) === po &&
      core.ref(item.fields.sku) === sku && core.supplierKey(item.fields.supplier) === seller && (!f.quoteId || core.ref(f.quoteId) === core.ref(item.fields.quoteId)));
    const approvals = file.quoteApprovals ?? {};
    const approved = quotes.filter(item => isQuoteApproved(item, approvals[item.id]));
    const latest = approved.length === 1 ? approved[0] : null;
    if (!latest) {
      add('Approved price', approved.length > 1 ? 'Human review' : 'Incomplete',
        approved.length > 1 ? 'More than one approved quote matches this invoice.' : 'There is no current approval for an exact supplier, order and SKU quote.',
        approved.length > 1 ? 'Enter the agreed supplier quote reference on the invoice.' : 'Import the agreed quote and have a reviewer approve its current terms.', quotes);
    } else {
      const availableFees = core.amount(latest.fields.fees);
      const lineFreight = core.amount(f.fees || '0');
      const pricedQuote = invoice.lineNumber ? { ...latest, fields: { ...latest.fields, fees: f.fees || '0' } } : latest;
      const agreed = core.costFor(pricedQuote, quantity);
      const quotedDay = core.date(latest.fields.date), issued = core.date(f.date), expiry = core.date(latest.fields.validThrough);
      if ((latest.fields.validThrough && expiry === null) || quotedDay === null || issued === null || quotedDay > issued) {
        add('Approved price', 'Incomplete', 'Quote and invoice dates do not establish when the price applied.', 'Verify the quote and invoice dates.', [latest]);
      } else if (expiry !== null && expiry < issued) {
        add('Approved price', 'Human review', `Quote ${latest.label} expired before the invoice date.`, 'Ask the approver to confirm the agreed price and record updated terms.', [latest]);
      } else if (invoice.lineNumber && (availableFees === null || availableFees < 0 || lineFreight === null)) {
        add('Approved price', 'Incomplete', 'The quoted freight allowance or billed freight cannot be checked.', 'Verify the freight on the quote and invoice line.', [latest]);
      } else if (!agreed || !currency || !core.declaredCurrency(latest.fields) || currency !== agreed.currency || subtotal === null) {
        add('Approved price', 'Incomplete', 'The invoice subtotal and approved quote are unavailable in a common stated currency.',
          'Verify the currency, unit price, and separately quoted fees.', [latest]);
      } else {
        const exact = subtotal === agreed.cents && (!invoice.lineNumber || lineFreight <= availableFees);
        add('Approved price', exact ? 'Verified' : 'Contradictory',
          [`Approved quote ${latest.label} calculates ${core.money(agreed.cents, currency)} for ${quantity} units including ${invoice.lineNumber ? 'the stated line freight' : 'quoted fees'}.`,
            `Invoice subtotal is ${core.money(subtotal, currency)}.${invoice.lineNumber && lineFreight > availableFees ? ' The line freight also exceeds the approved freight allowance.' : ''}`],
          exact ? '' : 'Check staged fees, discounts or updated terms and record the agreed correction.', [latest]);
      }
      const baseline = assessment.specsBySku.get(sku);
      const keys = core.specs.filter(key => baseline?.fields[key]);
      const absent = keys.filter(key => !latest.fields[key]);
      const differences = keys.filter(key => latest.fields[key] && !globalThis.RelayEngine.compareValue(baseline.fields[key], latest.fields[key]));
      if (!keys.length || absent.length) {
        add('Technical specification', 'Incomplete', keys.length ? `Quote omits ${absent.map(key => core.fieldLabels[key]).join(', ')}.` : 'An approved specification is missing from the workspace.',
          'Import the approved product specification and confirm the matching quote fields.', [latest, baseline]);
      }
      if (differences.length) {
        add('Technical specification', 'Contradictory', differences.map(key => `${core.fieldLabels[key]} · approved “${baseline.fields[key]}” · quote “${latest.fields[key]}”.`),
          'Ask engineering and procurement to reconcile the incompatible terms.', [latest, baseline]);
      } else if (keys.length && !absent.length) {
        add('Technical specification', 'Verified', `Quote matches the ${keys.length} recorded attributes in the approved baseline.`, '', [latest, baseline]);
      }
    }

    const receipt = order && assessment.receivingByOrder.get(order.id)?.find(row => row.invoiceIds.includes(invoice.id));
    if (!receipt) {
      add('Missing goods receipt', 'Incomplete', 'No receipt for this supplier and order line is linked to the saved invoice.',
        'Record an accepted delivery or import its receiving note. Confirm whether the source document already exists elsewhere.', [order]);
    } else if (receipt.unmatched === null || receipt.coverage?.get(invoice.id)?.uncovered === null) {
      add('Goods acceptance', 'Incomplete', 'Recorded receipts and invoice quantities cannot be reconciled.',
        'Verify each invoice quantity and the accepted and rejected counts.', receipt.receiptIds);
    } else if (receipt.coverage?.get(invoice.id)?.uncovered === 0 && receipt.unmatched > 0) {
      add('Goods acceptance', 'Verified', 'Recorded acceptance covers this invoice after allocating units to older dated invoices first.', '',
        [...receipt.receiptIds, ...receipt.invoiceIds]);
    } else if (receipt.unmatched === 0) {
      add('Goods acceptance', 'Verified', `${receipt.accepted} accepted units cover ${receipt.billed} billed units across this supplier and order line.`, '',
        [...receipt.receiptIds, ...receipt.invoiceIds]);
    } else if (invoice.lineNumber) {
      const coverage = receipt.coverage?.get(invoice.id);
      const text = coverage?.uncovered > 0 ? `${coverage.uncovered} billed units of this item on the invoice lack recorded acceptance.`
        : 'The linked supplier and order line has billed units above recorded acceptance.';
      add('Goods acceptance', 'Contradictory', text, 'Check the matched delivery and invoice lines before approving.', [...receipt.receiptIds, ...receipt.invoiceIds]);
    }
    return { invoice, order, latest, receipt };
  }

  function checkFreight(file, lineChecks, add) {
    const distinct = new Map(lineChecks.filter(item => item.latest && item.invoice.lineNumber).map(item => [item.latest.id, item.latest]));
    if (!distinct.size) return;
    const all = file.records.filter(item => item.type === 'invoice').flatMap(item => core.invoiceDetails(item).rows);
    for (const quote of distinct.values()) {
      const f = quote.fields;
      const allowance = core.amount(f.fees);
      if (!allowance) continue;
      const rows = all.filter(row => {
        const values = row.fields;
        return core.ref(values.orderId) === core.ref(f.orderId) && core.ref(values.sku) === core.ref(f.sku) &&
          core.supplierKey(values.supplier) === core.supplierKey(f.supplier) && (!values.quoteId || core.ref(values.quoteId) === core.ref(f.quoteId));
      });
      const noReference = lineChecks.some(item => item.latest?.id === quote.id && !item.invoice.fields.quoteId);
      if (rows.some(row => !row.lineNumber || !row.fields.quoteId) || noReference) {
        add('Combined freight allowance', 'Human review', 'One or more invoice lines lack an explicit quote reference or freight breakdown.',
          'Enter the quote reference and the freight charged on each related invoice line.', [quote, ...rows]);
        continue;
      }
      const amounts = rows.map(row => core.amount(row.fields.fees || '0'));
      const freight = amounts.reduce((sum, value) => sum + value, 0);
      const currency = core.declaredCurrency(f);
      if (!currency || amounts.some(value => value === null) || !Number.isSafeInteger(freight) ||
          rows.some(row => core.declaredCurrency(row.fields) !== currency)) {
        add('Combined freight allowance', 'Incomplete', 'Billed freight on related lines cannot be totalled in the approved quote currency.',
          'Check the freight and currency on each related line.', [quote, ...rows]);
      } else if (freight > allowance) {
        add('Combined freight exceeds the quote allowance', 'Contradictory',
          [`Quote ${quote.label} allows ${core.money(allowance, currency)} freight in total.`, `The related invoice lines charge ${core.money(freight, currency)}.`],
          'Check for repeated freight charges or a separately approved delivery fee.', [quote, ...rows]);
      } else {
        add('Combined freight allowance', 'Verified', `Quote ${quote.label} allows ${core.money(allowance, currency)} freight. Linked lines charge ${core.money(freight, currency)} in total.`,
          '', [quote, ...rows]);
      }
    }
  }

  const person = name => String(name ?? '').trim().normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ');
  const triggers = (fields, policy) => core.declaredCurrency(fields) === policy.currency && core.amount(fields.total) > policy.cents &&
    (core.date(fields.date) ?? -Infinity) >= core.date(policy.effective);

  function draftPolicy(file, input) {
    if (input.previous !== undefined && input.previous !== (file.invoicePolicyDraft?.id ?? '')) throw new Error('The policy draft changed. Review it before saving another version.');
    const cents = core.amount(input.amount), currency = String(input.currency ?? '');
    const effective = String(input.effective ?? ''), manager = String(input.manager ?? '').trim();
    const author = String(input.author ?? '').trim();
    if (cents === null || cents < 1 || !['INR', 'USD', 'EUR', 'GBP'].includes(currency) ||
        core.declaredCurrency({ total: input.amount, currency }) !== currency ||
        !/^\d{4}-\d\d-\d\d$/.test(effective) || core.date(effective) === null ||
        !manager || manager.length > 80 || !author || author.length > 80) throw new Error('Enter a threshold, currency, effective date, manager, and author.');
    const draft = { id: globalThis.crypto.randomUUID(), cents, currency, effective, manager, author };
    return { ...file, invoicePolicyDraft: draft };
  }

  function publishPolicy(file, input) {
    const draft = file.invoicePolicyDraft;
    const author = String(input.author ?? '').trim();
    if (!draft || draft.id !== input.id || !author || author.length > 80 || person(author) === person(draft.author)) {
      throw new Error('A different reviewer must approve the current policy draft.');
    }
    const policy = { ...draft, approvedBy: author, at: new Date().toISOString() };
    return { ...file, invoicePolicy: policy, invoicePolicyDraft: null, invoicePolicyHistory: [...(file.invoicePolicyHistory ?? []), policy] };
  }

  function managerReview(file, id, input) {
    const report = evaluate(file, id);
    const author = String(input.author ?? '').trim(), note = String(input.note ?? '').trim();
    if (!report.needsManager || report.base !== input.base || !author || person(author) !== person(report.manager) || !note || note.length > 500) {
      throw new Error('The manager named in the active policy must sign off on the current evidence.');
    }
    const item = { id, signature: report.base, author, note, at: new Date().toISOString() };
    return { ...file, invoiceManagerReviews: [...(file.invoiceManagerReviews ?? []), item] };
  }

  function isQuoteApproved(quote, approval) {
    return approval?.version === recordsVersion(quote) && approval?.revision === quote.revision && globalThis.RelaySourcing.active(quote);
  }

  function approveQuote(file, id, input) {
    const record = file.records.find(item => item.id === id && item.type === 'quote');
    const author = String(input.author ?? '').trim(), note = String(input.note ?? '').trim();
    if (!record || record.revision !== input.revision || !globalThis.RelaySourcing.active(record) ||
        !author || author.length > 80 || !note || note.length > 500) throw new Error('Open the current active quote and enter a reviewer and note.');
    if (isQuoteApproved(record, file.quoteApprovals?.[id])) throw new Error('The current quotation already has a review.');
    const review = { id, author, note, revision: record.revision, version: recordsVersion(record), at: new Date().toISOString() };
    return { ...file, quoteApprovals: { ...file.quoteApprovals, [id]: review }, quoteApprovalHistory: [...(file.quoteApprovalHistory ?? []), review] };
  }

  function reviewInvoice(file, id, input) {
    const report = evaluate(file, id);
    if (report.signature !== input.signature || report.approval ||
        (input.status === 'Held' && report.reviews.some(item => item.status === 'Held' && item.signature === report.signature))) {
      throw new Error('The evidence or decision changed. Review the latest invoice checks.');
    }
    const author = String(input.author ?? '').trim(), note = String(input.note ?? '').trim(), status = input.status;
    if (!author || author.length > 80 || !note || note.length > 500 || !['Approved', 'Held'].includes(status)) throw new Error('Enter a reviewer and decision note.');
    if (status === 'Approved' && report.state !== 'Verified') throw new Error('Invoice approval requires all current checks to be verified.');
    if (status === 'Approved' && report.signoff && person(author) === person(report.signoff.author)) throw new Error('The invoice reviewer and manager signer must be different.');
    const correctedHold = status === 'Approved' ? report.reviews.findLast(item => item.status === 'Held') : undefined;
    return { ...file, invoiceReviews: [...(file.invoiceReviews ?? []), { id, author, note, status, signature: report.signature,
      checks: report.checks, correctedHoldAt: correctedHold?.at, at: new Date().toISOString() }] };
  }

  function simulateOrder(file, id, proposed, orderId) {
    const current = evaluate(file, id);
    const quantity = core.integer(proposed);
    const order = orderId ? current.orders.find(record => record.id === orderId) : current.orders.length === 1 ? current.orders[0] : null;
    if (!quantity || !order || !core.integer(order.fields.quantity)) throw new Error('Choose a matching order line and enter a positive whole quantity.');
    const record = { ...order, fields: { ...order.fields, quantity: String(quantity) } };
    const snapshot = { ...file, records: file.records.map(item => item.id === order.id ? record : item) };
    const changed = evaluate(snapshot, id);
    const assess = workspace => core.assess(workspace.records, workspace.events, workspace.decisions, workspace.reviewHistory);
    const related = result => result.issues.filter(issue => issue.ids.includes(order.id));
    const before = related(assess(file)), after = related(assess(snapshot));
    const old = new Map(before.map(issue => [issue.id, issue.signature]));
    const next = new Set(after.map(issue => issue.id));
    const price = core.amount(order.fields.unitPrice), currency = core.declaredCurrency(order.fields);
    const change = price !== null && price >= 0 ? (quantity - core.integer(order.fields.quantity)) * price : null;
    return { from: core.integer(order.fields.quantity), quantity, order, current: current.state, state: changed.state,
      newIssues: after.filter(issue => old.get(issue.id) !== issue.signature), cleared: before.filter(issue => !next.has(issue.id)),
      valueChange: currency && Number.isSafeInteger(change) ? { cents: change, currency } : null };
  }

  function missingReceipts(file, assessment) {
    const orders = new Map();
    for (const order of file.records.filter(record => record.type === 'order')) {
      const key = [core.ref(order.fields.orderId), core.ref(order.fields.sku)].join('|');
      orders.set(key, orders.has(key) ? null : order.id);
    }
    const matched = new Map([...assessment.receivingByOrder].map(([id, rows]) => [id, new Set(rows.flatMap(row => row.invoiceIds))]));
    return file.records.filter(record => record.type === 'invoice').flatMap(invoice => {
      const lines = core.invoiceDetails(invoice).rows.flatMap(row => {
        const po = core.ref(row.fields.orderId), sku = core.ref(row.fields.sku);
        const orderId = orders.get(`${po}|${sku}`);
        return po && sku && orderId && !matched.get(orderId)?.has(invoice.id) ? [{ row, orderId }] : [];
      });
      return lines.length ? [{ invoice, lines }] : [];
    });
  }

  globalThis.RelayFirewall = Object.freeze({ evaluate, reviewInvoice, approveQuote, isQuoteApproved, draftPolicy, publishPolicy, managerReview,
    triggers, simulateOrder, missingReceipts });
})();
