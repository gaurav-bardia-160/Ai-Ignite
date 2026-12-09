(() => {
  'use strict';
  const normalize = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const ref = value => normalize(value).replace(/ /g, '');
  const supplierKey = value => ref(normalize(value).replace(/\b(?:private|pvt|limited|ltd|llc|llp|inc|incorporated)\b/g, ''));
  const currencies = ['INR', 'USD', 'EUR', 'GBP'];
  const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const date = value => {
    const input = String(value ?? '').trim();
    if (!input) return null;
    if (/^\d{5}$/.test(input) && +input >= 30000 && +input <= 65000) return +Date.UTC(1899, 11, 30) + +input * 864e5;
    const numeric = input.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
    const dayFirst = input.match(/^(\d{1,2}) ([a-z]{3,9}) (\d{4})$/i);
    const monthFirst = input.match(/^([a-z]{3,9}) (\d{1,2}),? (\d{4})$/i);
    let iso = input;
    if (numeric) iso = `${numeric[3]}-${numeric[2].padStart(2, '0')}-${numeric[1].padStart(2, '0')}`;
    else if (dayFirst || monthFirst) {
      const [, day, month, year] = dayFirst ?? [null, monthFirst[2], monthFirst[1], monthFirst[3]];
      const name = month.toLowerCase().replace(/^sept$/, 'sep');
      const index = months.findIndex(value => value === name || value.slice(0, 3) === name);
      if (index === -1) return null;
      iso = `${year}-${String(index + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
    if (!/^\d{4}-\d\d-\d\d$/.test(iso)) return null;
    const parsed = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(+parsed) && parsed.toISOString().startsWith(iso) ? +parsed : null;
  };
  const integer = value => /^\d+$/.test(String(value ?? '').trim()) && Number.isSafeInteger(+value) ? +value : null;
  function amount(value) {
    const text = String(value ?? '').trim();
    const match = text.match(/^\s*(-?)\s*(?:INR|USD|GBP|EUR|Rs\.?|₹|\$|€|£)?\s*((?:\d{1,3}(?:,\d{2,3})*,\d{3})|\d+)(?:\.(\d{1,2}))?\s*(?:INR|USD|GBP|EUR)?$/i);
    if (!match) return null;
    const cents = (Number(match[2].replace(/,/g, '')) * 100 + Number((match[3] || '').padEnd(2, '0'))) * (match[1] ? -1 : 1);
    return Number.isSafeInteger(cents) ? cents : null;
  }
  const safe = value => Number.isSafeInteger(value) ? value : null;
  const money = (cents, currency) => cents === null ? 'Unavailable' : new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(cents / 100);
  const declaredCurrency = fields => {
    const tokens = [fields.currency, fields.total, fields.subtotal, fields.amount, fields.unitPrice, fields.fees].filter(Boolean).join(' ');
    const seen = currencies.filter(code => new RegExp(`(?<![a-z])${code}(?![a-z])`, 'i').test(tokens) || ({ INR: /₹|\bRs\.?\s*\d/i, USD: /\$/, EUR: /€/, GBP: /£/ })[code].test(tokens));
    return seen.length > 1 || fields.currency && !currencies.includes(String(fields.currency).toUpperCase().trim()) ? null : seen[0];
  };
  const currencyOf = fields => {
    const currency = declaredCurrency(fields);
    return currency === undefined ? 'INR' : currency;
  };
  const fieldLabels = {
    orderId: 'Purchase order', customer: 'Customer', due: 'Needed by', sku: 'SKU', quantity: 'Quantity', supplier: 'Supplier',
    quoteId: 'Quote number', available: 'Available quantity', unitPrice: 'Unit price', fees: 'Freight and fees', leadDays: 'Lead days',
    minQuantity: 'Minimum order quantity', validThrough: 'Valid through', promisedDelivery: 'Promised delivery date',
    invoiceId: 'Invoice number', total: 'Invoice total', subtotal: 'Subtotal', tax: 'Tax', date: 'Document date',
    invoiceItems: 'Invoice lines', lineNumber: 'Line number', lineSubtotal: 'Line subtotal', lineFreight: 'Line freight',
    receiptId: 'Goods receipt number', accepted: 'Accepted units', rejected: 'Rejected units', receiver: 'Received by',
    paymentId: 'Payment reference', amount: 'Payment amount', status: 'Status', currency: 'Currency',
    voltage: 'Voltage', current: 'Current', connector: 'Connector', width: 'Mounting width', weight: 'Weight', cable: 'Cable length',
    pack: 'Pack quantity', barcode: 'Barcode', warning: 'Warning', country: 'Country of origin', title: 'Product name'
  };
  const specs = Object.freeze(['voltage', 'current', 'connector', 'width', 'weight', 'cable', 'pack', 'barcode', 'warning', 'country']);
  const types = {
    order: { name: 'Customer order', group: 'Sales', required: ['orderId'], fields: ['orderId', 'customer', 'sku', 'title', 'quantity', 'unitPrice', 'currency', 'date', 'due', 'status'] },
    quote: { name: 'Supplier quotation', group: 'Purchasing', required: ['supplier'], fields: ['quoteId', 'orderId', 'sku', 'title', 'supplier', 'available', 'minQuantity', 'unitPrice', 'fees', 'leadDays', 'currency', 'date', 'validThrough', 'promisedDelivery', 'status', ...specs] },
    invoice: { name: 'Invoice', group: 'Finance', required: ['invoiceId', 'supplier'], fields: ['invoiceId', 'orderId', 'quoteId', 'supplier', 'sku', 'quantity', 'subtotal', 'tax', 'total', 'currency', 'date', 'invoiceItems'] },
    receipt: { name: 'Goods receipt', group: 'Receiving', required: ['receiptId', 'orderId', 'sku', 'supplier', 'accepted', 'date'], fields: ['receiptId', 'orderId', 'sku', 'supplier', 'accepted', 'rejected', 'date', 'receiver'] },
    payment: { name: 'Payment', group: 'Finance', required: ['invoiceId', 'amount'], fields: ['paymentId', 'invoiceId', 'supplier', 'amount', 'currency', 'date', 'status'] },
    spec: { name: 'Product specification', group: 'Product and quality', required: ['sku'], fields: ['sku', 'title', ...specs] },
    listing: { name: 'Product listing', group: 'Product and quality', required: ['sku'], fields: ['sku', 'title', ...specs] },
    packaging: { name: 'Packaging proof', group: 'Product and quality', required: ['sku'], fields: ['sku', 'title', ...specs] }
  };
  const labelId = (kind, f) => ({ order: f.orderId, quote: f.quoteId || f.supplier, invoice: f.invoiceId, receipt: f.receiptId, payment: f.paymentId || f.invoiceId, spec: f.sku, listing: f.sku, packaging: f.sku })[kind];
  const recordKey = (kind, f) => `${kind}:${({ order: [f.orderId, f.sku], quote: f.quoteId ? [supplierKey(f.supplier), f.quoteId, f.sku] : [f.orderId, f.sku, supplierKey(f.supplier), f.date], invoice: [supplierKey(f.supplier), f.invoiceId], receipt: [supplierKey(f.supplier), f.receiptId, f.orderId, f.sku], payment: f.paymentId ? [supplierKey(f.supplier), f.paymentId] : [f.invoiceId, supplierKey(f.supplier), f.date, f.amount], spec: [f.sku], listing: [f.sku || f.barcode || f.title], packaging: [f.sku || f.barcode || f.title] })[kind].map(ref).join('|')}`;
  function missing(kind, fields) {
    if (['listing', 'packaging'].includes(kind) && (String(fields.title ?? '').trim() || String(fields.barcode ?? '').trim())) return [];
    if (kind === 'receipt') {
      const invalid = ['receiptId', 'orderId', 'sku'].filter(key => !ref(fields[key]));
      if (!supplierKey(fields.supplier)) invalid.push('supplier');
      if (date(fields.date) === null) invalid.push('date');
      const accepted = integer(fields.accepted), rejected = receiptRejected(fields);
      if (accepted === null || accepted === 0 && rejected === 0) invalid.push('accepted');
      if (rejected === null || accepted !== null && safe(accepted + rejected) === null) invalid.push('rejected');
      return invalid;
    }
    return types[kind].required.filter(key => !String(fields[key] ?? '').trim());
  }
  function makeRecord(kind, fields, source = '') {
    const clean = Object.fromEntries(types[kind].fields.filter(key => String(fields[key] ?? '').trim()).map(key =>
      [key, String(fields[key]).trim().slice(0, key === 'invoiceItems' ? 24001 : 500)]));
    const identity = recordKey(kind, clean);
    return { id: identity, identity, type: kind, fields: clean, label: labelId(kind, clean) || clean.barcode || clean.title, source: String(source).slice(0, 250) };
  }
  const groupBy = (items, key) => {
    const map = new Map();
    for (const item of items) { const value = key(item); if (value) { if (!map.has(value)) map.set(value, []); map.get(value).push(item); } }
    return map;
  };
  const invoiceLineKeys = Object.freeze(['lineNumber', 'orderId', 'sku', 'quantity', 'lineSubtotal', 'quoteId', 'lineFreight']);
  function invoiceDetails(invoice) {
    const f = invoice.fields;
    if (!f.invoiceItems) return { expanded: false, rows: [invoice], errors: [], subtotal: null };
    const source = f.invoiceItems.trim().split(/\r?\n/).filter(line => line.trim());
    if (!source.length) return { expanded: true, rows: [], errors: ['Add the printed line breakdown.'], subtotal: null };
    if (source.length > 100 || f.invoiceItems.length > 24000) return { expanded: true, rows: [], errors: ['Use up to 100 lines and 24,000 characters per invoice.'], subtotal: null };
    const rows = [], errors = [], seen = new Set();
    let sum = 0;
    for (const [index, line] of source.entries()) {
      const cells = line.split('|').map(cell => cell.trim());
      const [number, order, sku, units, subtotal, quote = '', freight = '0'] = cells;
      const cents = amount(subtotal), shipping = amount(freight || '0');
      if (cells.length < 5 || cells.length > 7 || !ref(number) || !ref(order) || !ref(sku) || !integer(units) ||
          cents === null || cents < 0 || shipping === null || shipping < 0 || shipping > cents ||
          declaredCurrency({ currency: declaredCurrency(f), subtotal, fees: freight }) === null) {
        errors.push(`Row ${index + 1} needs a line number, order, SKU, positive quantity and valid subtotal and freight in the invoice currency.`);
        continue;
      }
      if (seen.has(ref(number))) { errors.push(`Line number ${number} occurs more than once.`); continue; }
      seen.add(ref(number));
      sum = sum === null ? null : safe(sum + cents);
      rows.push({ ...invoice, lineNumber: number, label: `${invoice.label} · line ${number}`,
        fields: { ...f, orderId: order, sku, quantity: units, subtotal, quoteId: quote, fees: freight, total: subtotal } });
    }
    if (sum === null) errors.push('The line subtotal sum exceeds the supported amount.');
    return { expanded: true, rows, errors, subtotal: errors.length ? null : sum };
  }
  const words = value => new Set(normalize(value).replace(/\b(?:the|a|an|of|with|for|and)\b/g, '').split(/\s+/).filter(Boolean));
  function nameSimilarity(a, b) {
    const left = words(a);
    const right = words(b);
    const matched = [...left].filter(term => right.has(term)).length;
    if (!left.size || !right.size) return 0;
    const numbers = value => (normalize(value).match(/\d+/g) ?? []).join(' ');
    if (numbers(a) && numbers(b) && numbers(a) !== numbers(b)) return 0;
    const trigrams = set => new Set([...set].flatMap(token => Array.from({ length: Math.max(0, token.length - 2) }, (_, index) => token.slice(index, index + 3))));
    const aChars = trigrams(left), bChars = trigrams(right);
    const characterScore = aChars.size && bChars.size ? 2 * [...aChars].filter(value => bChars.has(value)).length / (aChars.size + bChars.size) : 0;
    return Math.max(2 * matched / (left.size + right.size), characterScore * .91);
  }
  const settled = value => ['paid', 'settled', 'cleared', 'completed'].includes(normalize(value));
  const pending = value => ['pending', 'scheduled', 'queued', 'approved for payment'].includes(normalize(value));
  const inactive = value => ['closed', 'delivered', 'cancelled', 'canceled', 'fulfilled', 'rejected', 'used'].includes(normalize(value));

  function arrival(start, value) {
    const match = String(value ?? '').trim().match(/^(\d+)\s*(?:(business|working|calendar)\s+days?|days?)?$/i);
    if (!match || start === null || Number(match[1]) > 3660) return null;
    const days = Number(match[1]);
    const working = /^(?:business|working)$/i.test(match[2] ?? '');
    if (!working) return { at: start + days * 864e5, description: `${days} calendar days` };
    let at = start, remaining = days;
    while (remaining > 0) {
      at += 864e5;
      const weekday = new Date(at).getUTCDay();
      if (weekday > 0 && weekday < 6) remaining -= 1;
    }
    return { at, description: `${days} business days (weekends excluded)` };
  }

  function costFor(quote, quantity) {
    const unit = amount(quote.fields.unitPrice);
    const fees = amount(quote.fields.fees);
    const currency = currencyOf(quote.fields);
    if (unit === null || unit < 0 || fees === null || fees < 0 || !currency || !quantity) return null;
    const cents = safe(unit * quantity + fees);
    return cents === null ? null : { cents, currency };
  }

  function scenario(order, quote, alternative, quantity, start) {
    const first = costFor(quote, quantity);
    const second = costFor(alternative, quantity);
    const salePrice = amount(order.fields.unitPrice);
    const orderCurrency = currencyOf(order.fields);
    const proceeds = salePrice !== null && salePrice >= 0 && orderCurrency && quantity > 0 ? safe(salePrice * quantity) : null;
    const contribution = cost => proceeds !== null && cost?.currency === orderCurrency ? { cents: proceeds - cost.cents, currency: orderCurrency } : null;
    const need = date(order.fields.due);
    const startDay = date(start);
    const evaluate = candidate => {
      const available = integer(candidate.fields.available);
      const delivery = arrival(startDay, candidate.fields.leadDays);
      return { shortage: available === null ? null : Math.max(0, quantity - available),
        daysLate: delivery === null || need === null ? null : Math.max(0, Math.ceil((delivery.at - need) / 864e5)) };
    };
    return { first, second, difference: first && second && first.currency === second.currency ? { cents: second.cents - first.cents, currency: first.currency } : null,
      orderValue: proceeds === null ? null : { cents: proceeds, currency: orderCurrency }, contribution: [contribution(first), contribution(second)],
      quote: evaluate(quote), alternative: evaluate(alternative) };
  }

  function approvedSpecs(records, history) {
    const approved = new Map();
    const revisions = [...history.map(event => event.record).filter(Boolean), ...records];
    for (const record of revisions) if (record.type === 'spec' && record.approved) approved.set(ref(record.fields.sku), record);
    return approved;
  }

  function receiptRejected(fields) {
    return String(fields.rejected ?? '').trim() ? integer(fields.rejected) : 0;
  }

  function receivedTotal(records, read) {
    let total = 0;
    for (const record of records) {
      const units = read(record.fields);
      if (units === null || !Number.isSafeInteger(total + units)) return null;
      total += units;
    }
    return total;
  }

  // Estimate only when each invoice implies the same whole-cent pre-tax rate in a stated currency.
  function receivingExposure(invoices, unmatched) {
    let rate, currency;
    for (const { fields } of invoices) {
      const freight = fields.invoiceItems ? amount(fields.fees || '0') : 0;
      const total = amount(fields.subtotal), units = integer(fields.quantity), code = declaredCurrency(fields);
      const subtotal = total === null || freight === null ? null : safe(total - freight);
      if (!code || subtotal === null || subtotal <= 0 || !units || subtotal % units !== 0) return null;
      const each = subtotal / units;
      if (rate !== undefined && (rate !== each || currency !== code)) return null;
      rate = each;
      currency = code;
    }
    const cents = safe(rate * unmatched);
    return cents === null ? null : { cents, currency, label: 'Estimated pre-tax value of unmatched units' };
  }

  // Older dated invoices consume acceptance first. Invoices with the same date share one pool.
  function coverageByInvoice(bills, accepted, billed) {
    const groups = groupBy(bills, record => record.id);
    const result = new Map();
    if (accepted === null || billed === null) return result;
    if (bills.some(record => date(record.fields.date) === null)) {
      for (const id of groups.keys()) result.set(id, { uncovered: accepted >= billed ? 0 : null, pooled: true, units: receivedTotal(groups.get(id), f => integer(f.quantity)) });
      return result;
    }
    const dated = groupBy(bills, record => 'day:' + date(record.fields.date));
    let available = accepted;
    for (const entries of [...dated.values()].sort((a, b) => date(a[0].fields.date) - date(b[0].fields.date))) {
      const siblings = groupBy(entries, item => item.id);
      const cohort = receivedTotal(entries, f => integer(f.quantity));
      for (const [id, rows] of siblings) {
        const units = receivedTotal(rows, f => integer(f.quantity));
        const uncovered = available >= cohort ? 0 : siblings.size === 1 || available === 0 ? Math.max(0, units - available) : null;
        result.set(id, { uncovered, pooled: siblings.size > 1, units });
      }
      available = Math.max(0, available - cohort);
    }
    return result;
  }

  function reconcileReceipts(receipts, orders, invoices, link, issue) {
    const summaries = new Map();
    if (!receipts.length) return summaries;
    const line = f => ref(f.orderId) && ref(f.sku) ? `${ref(f.orderId)}|${ref(f.sku)}` : '';
    const source = f => line(f) && supplierKey(f.supplier) ? `${line(f)}|${supplierKey(f.supplier)}` : '';
    const orderLines = groupBy(orders, item => line(item.fields));
    const invoiceGroups = groupBy(invoices, item => source(item.fields));
    const groups = new Map();
    for (const receipt of receipts) {
      const f = receipt.fields;
      const fieldsToCheck = missing('receipt', f);
      if (fieldsToCheck.length) issue('receipt-data', 'Goods receipt needs verification',
        [`${receipt.label}: check ${fieldsToCheck.map(key => fieldLabels[key]).join(', ')}.`], [receipt],
        'Check the signed receipt, item reference, date and unit counts before reconciling invoices.', 'Possible');
      const matches = orderLines.get(line(f)) ?? [];
      if (matches.length !== 1) {
        if (line(f)) issue('receipt-unmatched', 'Goods receipt has no unique order line',
          [`Receipt ${receipt.label} from ${f.supplier} names order ${f.orderId}, SKU ${f.sku}.`, `${matches.length} saved order lines match those references.`],
          [receipt, ...matches], 'Verify the order reference and SKU or import the missing order line.', 'Possible');
        continue;
      }
      const order = matches[0];
      link(order, receipt, 'Goods receipt cites the same purchase order and SKU');
      const key = source(f);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, { order, receipts: [], valid: true });
      const group = groups.get(key);
      group.receipts.push(receipt);
      if (fieldsToCheck.length) group.valid = false;
      if (!fieldsToCheck.length && receiptRejected(f) > 0) issue('receipt-rejected', 'Receiving recorded rejected units',
        [`${f.supplier} · receipt ${receipt.label} on ${f.date} for ${f.orderId}, SKU ${f.sku}.`,
          `${integer(f.accepted)} accepted and ${receiptRejected(f)} rejected.`], [receipt, order],
        'Check the receiving note and confirm the replacement or credit with the supplier.');
    }
    for (const [key, group] of groups) {
      const { order, receipts, valid } = group;
      const bills = invoiceGroups.get(key) ?? [];
      const seller = receipts[0].fields.supplier;
      const accepted = valid ? receivedTotal(receipts, f => integer(f.accepted)) : null;
      const rejected = valid ? receivedTotal(receipts, receiptRejected) : null;
      const billed = bills.length ? receivedTotal(bills, f => {
        const qty = integer(f.quantity);
        const total = amount(f.total);
        return qty > 0 && !(total !== null && total < 0) ? qty : null;
      }) : null;
      const unmatched = accepted !== null && billed !== null ? Math.max(0, billed - accepted) : null;
      const related = [order, ...receipts, ...bills];
      const evidence = [`${seller} · order ${order.label}, SKU ${order.fields.sku}.`,
        ...receipts.map(item => `Receipt ${item.label}: ${item.fields.accepted ?? 'unknown'} accepted, ${item.fields.rejected || '0'} rejected.`),
        ...bills.map(item => `Invoice ${item.label}: ${item.fields.quantity ?? 'unknown'} billed units.`)];
      let status = 'Awaiting invoice';
      if (accepted === null || rejected === null || bills.length && billed === null) {
        status = 'Check source quantities';
        issue('receipt-data', 'Receiving totals need verification', evidence, related,
          'Check incomplete counts, credit documents and quantity ranges before reconciling this supplier.', 'Possible');
      } else if (unmatched > 0) {
        status = 'Billed above accepted';
        const exposure = receivingExposure(bills, unmatched);
        evidence.push(`${billed} billed less ${accepted} accepted leaves ${unmatched} units without matching recorded acceptance.`);
        if (exposure) evidence.push(`Estimate uses ${money(exposure.cents / unmatched, exposure.currency)} per unit from the invoice subtotal, before tax${bills.some(item => item.lineNumber) ? ' and separately stated line freight' : ''}.`);
        issue('receipt-billing-gap', 'Billed units exceed recorded acceptance', evidence, related,
          'Check for missing receipts, rejected goods, later shipments or credits before approving the invoice.', 'Documented', exposure);
      } else if (billed !== null) status = accepted === billed ? 'Quantities match' : 'Partly billed';
      if (new Set(bills.map(item => item.id)).size === 1 && receipts.length === 1) link(receipts[0], bills[0], 'Same supplier, purchase order and SKU');
      const rows = summaries.get(order.id) ?? [];
      rows.push({ supplier: seller, accepted, rejected, billed, unmatched, status,
        receiptIds: receipts.map(item => item.id), invoiceIds: [...new Set(bills.map(item => item.id))], coverage: coverageByInvoice(bills, accepted, billed) });
      summaries.set(order.id, rows);
    }
    for (const [orderId, rows] of summaries) {
      const order = orders.find(item => item.id === orderId);
      const expected = integer(order.fields.quantity);
      if (expected === null || rows.some(row => row.accepted === null)) continue;
      const accepted = safe(rows.reduce((sum, row) => sum + row.accepted, 0));
      if (accepted !== null && accepted > expected) {
        const ids = new Set(rows.flatMap(row => row.receiptIds));
        issue('receipt-over-order', 'Accepted units exceed the order quantity',
          [`Order ${order.label} lists ${expected} units of ${order.fields.sku}.`,
            `Receiving records list ${accepted} accepted units across ${ids.size} receipt line(s).`],
          [order, ...receipts.filter(item => ids.has(item.id))], 'Check split deliveries and approved quantity changes against the receiving documents.');
      }
    }
    return summaries;
  }

  function assess(records, history = [], decisions = {}, reviewHistory = []) {
    const issues = [];
    const byIssueId = new Map();
    const links = new Map();
    const byType = groupBy(records, item => item.type);
    const orders = byType.get('order') ?? [];
    const invoices = byType.get('invoice') ?? [];
    const detailsByInvoice = new Map(invoices.map(invoice => [invoice.id, invoiceDetails(invoice)]));
    const invoiceRows = invoices.flatMap(invoice => detailsByInvoice.get(invoice.id).rows);
    const quotes = byType.get('quote') ?? [];
    const payments = byType.get('payment') ?? [];
    const invoiceRefs = groupBy(invoices, item => ref(item.fields.invoiceId));
    const ordersByRef = groupBy(orders, item => ref(item.fields.orderId));
    const quoteOrders = groupBy(quotes, item => ref(item.fields.orderId));
    const paymentsByRef = groupBy(payments, item => ref(item.fields.invoiceId));
    const billedByOrder = new Map();
    const ordersBySku = groupBy(orders, item => ref(item.fields.sku));
    const specsBySku = approvedSpecs(records, history);
    const confirmed = groupBy(reviewHistory.filter(item => item.status === 'Confirmed'), item => `${item.kind}:${supplierKey(item.supplier)}`);

    function link(a, b, basis, confidence = 'Matched') {
      if (a.id === b.id) return;
      const id = [a.id, b.id].sort().join('::');
      if (!links.has(id) || confidence === 'Matched') links.set(id, { a: a.id, b: b.id, basis, confidence });
    }
    function issue(kind, title, evidence, related, action, certainty = 'Documented', exposure = null) {
      const ids = [...new Set(related.map(item => item.id))].sort();
      const id = `${kind}:${ids.join('::')}`;
      const existing = byIssueId.get(id);
      if (existing) {
        existing.evidence = [...new Set([...existing.evidence, ...evidence])];
        existing.exposure = null;
        existing.signature = JSON.stringify([existing.evidence, existing.exposure]);
        existing.decision = decisions[id]?.signature === existing.signature ? decisions[id] : null;
        return;
      }
      const signature = JSON.stringify([evidence, exposure]);
      const decision = decisions[id]?.signature === signature ? decisions[id] : null;
      const supplier = related.find(item => item.fields.supplier)?.fields.supplier ?? '';
      const previous = confirmed.get(`${kind}:${supplierKey(supplier)}`) ?? [];
      const recurrence = new Set(previous.filter(item => item.id !== id).map(item => item.id)).size;
      const finding = { id, signature, kind, title, evidence, ids, action: recurrence ? `${action} Review ${recurrence} previously confirmed occurrence(s) before approving this case.` : action, certainty, exposure, decision, supplier, recurrence };
      issues.push(finding);
      byIssueId.set(id, finding);
    }
    const orderCandidates = f => (ordersByRef.get(ref(f.orderId)) ?? []).filter(item => !f.sku || !item.fields.sku || ref(item.fields.sku) === ref(f.sku));
    const forPurchaseOrder = (record, matches) => {
      const { orderId, sku } = record.fields;
      const all = ordersByRef.get(ref(orderId)) ?? [];
      if (sku && !matches.length && all.length && all.every(item => ref(item.fields.sku))) {
        issue('order-item-conflict', `${types[record.type].name} names an SKU absent from the order`,
          [`${record.label} names ${sku} for ${orderId}.`, `Recorded order SKUs: ${[...new Set(all.map(item => item.fields.sku))].join(', ')}.`],
          [record, ...all], 'Verify the item code or request a corrected document before using it.');
      } else if (!sku && all.length > 1) {
        issue('order-item-missing', `${types[record.type].name} cannot be assigned to an order line`,
          [`${record.label} references ${orderId}, which has ${all.length} saved lines.`, 'The document has no item code in the saved record.'],
          [record, ...all], 'Add the SKU or check whether the document covers the entire order.', 'Possible');
      }
    };

    for (const quote of quotes) {
      const f = quote.fields;
      const matches = orderCandidates(f);
      forPurchaseOrder(quote, matches);
      for (const order of matches) {
        if (!f.sku && (ordersByRef.get(ref(f.orderId))?.length ?? 0) > 1) continue;
        link(order, quote, 'Purchase order and item references');
        const wanted = integer(order.fields.quantity);
        const available = integer(f.available);
        if (wanted !== null && available !== null && available < wanted && !inactive(order.fields.status)) issue('availability', 'Quote is short of the order quantity',
          [`Order ${order.label} requests ${wanted} units.`, `${f.supplier} quoted ${available} available units.`], [order, quote], 'Ask the supplier to confirm the shortfall or check a split allocation in Scenario planning.');
        const need = date(order.fields.due), delivery = arrival(date(f.date), f.leadDays);
        if (need !== null && delivery && delivery.at > need && !inactive(order.fields.status)) issue('delivery', 'Quoted lead time may miss the order date',
          [`Order needed by ${order.fields.due}.`, `Quote dated ${f.date} with ${delivery.description} of lead time.`, 'Estimate assumes ordering on the quote date and uses no holiday calendar.'], [order, quote], 'Confirm the delivery date with the supplier before issuing the order.', 'Projected');
      }
    }

    for (const invoice of invoices) {
      const f = invoice.fields;
      const currency = currencyOf(f);
      const total = amount(f.total), subtotal = amount(f.subtotal), tax = amount(f.tax);
      if (!currency || total === null) issue('invoice-value', 'Invoice amount or currency needs verification',
        [`Invoice ${invoice.label} reports “${f.total || 'no total'}” and currency “${f.currency || 'unspecified'}”.`], [invoice], 'Check the source amount and currency before relying on financial comparisons.', 'Possible');
      if (currency && total !== null && subtotal !== null && tax !== null && safe(subtotal + tax) !== null && total !== subtotal + tax) issue('invoice-math', 'Invoice total does not reconcile',
        [`Printed total ${money(total, currency)}.`, `Subtotal plus tax ${money(subtotal + tax, currency)}.`], [invoice], 'Ask for a corrected invoice before approving it.', 'Documented', { cents: Math.abs(total - subtotal - tax), currency, label: 'Amount discrepancy' });
      const details = detailsByInvoice.get(invoice.id);
      if (details.errors.length) issue('invoice-lines-incomplete', 'Invoice lines need verification', details.errors, [invoice],
        'Compare each printed line with the saved breakdown and correct the references, amounts or duplicate line numbers.', 'Possible');
      if (details.expanded && details.subtotal !== null && subtotal !== null && currency && details.subtotal !== subtotal) {
        const difference = safe(Math.abs(details.subtotal - subtotal));
        issue('invoice-line-total', 'Invoice lines do not reconcile to the subtotal',
          [`Line subtotals sum to ${money(details.subtotal, currency)}. The invoice subtotal is ${money(subtotal, currency)}.`], [invoice],
          'Verify missing lines, document charges or discounts against the printed invoice.', 'Documented',
          difference === null ? null : { cents: difference, currency, label: 'Amount discrepancy' });
      }
    }
    for (const invoice of invoiceRows) {
      const f = invoice.fields;
      const currency = currencyOf(f), total = amount(f.total), subtotal = amount(f.subtotal);
      const matchingOrders = orderCandidates(f);
      forPurchaseOrder(invoice, matchingOrders);
      for (const order of matchingOrders) {
        if (matchingOrders.length > 1) continue;
        link(order, invoice, f.sku ? 'Purchase order and item references' : 'Purchase order reference');
        const billed = integer(f.quantity), wanted = integer(order.fields.quantity);
        if (billed > 0 && (invoice.lineNumber || total === null || total > 0)) {
          if (!billedByOrder.has(order.id)) billedByOrder.set(order.id, []);
          billedByOrder.get(order.id).push({ invoice, billed, order });
        }
        if (matchingOrders.length === 1 && billed !== null && wanted !== null && billed > wanted) issue('excess-billed', 'Invoice bills more units than ordered',
          [`Order ${order.label} lists ${wanted} units.`, `Invoice ${invoice.label} bills ${billed} units.`], [order, invoice], 'Check amendments, receipts and split shipments with procurement before approving.');
      }
      const options = (quoteOrders.get(ref(f.orderId)) ?? []).filter(item => supplierKey(f.supplier) && supplierKey(f.supplier) === supplierKey(item.fields.supplier) && (!f.sku || !item.fields.sku || ref(f.sku) === ref(item.fields.sku)));
      const pinned = f.quoteId ? quotes.filter(item => ref(item.fields.quoteId) === ref(f.quoteId) && supplierKey(item.fields.supplier) === supplierKey(f.supplier) && (!f.sku || !item.fields.sku || ref(f.sku) === ref(item.fields.sku))) : options;
      if (pinned.length === 1) {
        const quote = pinned[0];
        link(invoice, quote, f.quoteId ? 'Supplier and quote number' : 'Supplier and purchase order');
        if (f.orderId && quote.fields.orderId && ref(f.orderId) !== ref(quote.fields.orderId)) issue('quote-po', 'Invoice and referenced quote name different purchase orders',
          [`Invoice ${invoice.label} references ${f.orderId}.`, `Quote ${quote.label} references ${quote.fields.orderId}.`], [invoice, quote, ...matchingOrders], 'Verify the accepted purchase order and correct the reference with the supplier.');
        const billed = integer(f.quantity);
        const compared = costFor(quote, billed);
        if (!invoice.lineNumber && compared && currency && compared.currency === currency && subtotal !== null && subtotal > compared.cents) issue('quote-variance', 'Invoice subtotal exceeds the quoted cost',
          [`Invoice subtotal ${money(subtotal, currency)}.`, `Quote ${quote.label} for ${billed} units including its stated fees totals ${money(compared.cents, currency)}.`, 'The estimate assumes the invoice subtotal covers the same items and fees.'], [invoice, quote], 'Verify the accepted quote and any approved fees or price changes.', 'Possible', { cents: subtotal - compared.cents, currency, label: 'Potential price variance' });
      }
    }
    for (const invoice of invoices) {
      const f = invoice.fields, currency = currencyOf(f), total = amount(f.total);
      const linked = (paymentsByRef.get(ref(f.invoiceId)) ?? []).filter(payment => {
        const vendor = supplierKey(payment.fields.supplier);
        return vendor ? vendor === supplierKey(f.supplier) : (invoiceRefs.get(ref(f.invoiceId))?.length ?? 0) === 1;
      });
      linked.forEach(payment => link(invoice, payment, payment.fields.supplier ? 'Invoice reference and supplier' : 'Unique invoice reference'));
      for (const payment of linked) {
        const paymentCurrency = currencyOf(payment.fields);
        if (currency && paymentCurrency && currency !== paymentCurrency && (f.currency || /[₹$€£]/.test(f.total || '')) && (payment.fields.currency || /[₹$€£]/.test(payment.fields.amount || ''))) issue('payment-currency', 'Linked payment and invoice use different currencies',
          [`Invoice ${invoice.label} uses ${currency}.`, `Payment ${payment.label} uses ${paymentCurrency}.`], [invoice, payment], 'Verify the settlement currency and exchange-rate record before reconciling.');
      }
      const usable = linked.filter(payment => currency && currencyOf(payment.fields) === currency && amount(payment.fields.amount) > 0);
      const cleared = usable.filter(payment => settled(payment.fields.status));
      const queued = usable.filter(payment => pending(payment.fields.status));
      const paid = safe(cleared.reduce((sum, item) => sum + amount(item.fields.amount), 0));
      const scheduled = safe(queued.reduce((sum, item) => sum + amount(item.fields.amount), 0));
      if (paid !== null && total !== null && total > 0 && paid > total) issue('paid-excess', 'Recorded payments exceed the invoice',
        [`Invoice ${invoice.label} totals ${money(total, currency)}.`, `${cleared.length} settled payment record(s) total ${money(paid, currency)}.`], [invoice, ...cleared], 'Verify settlement in the bank or ledger, then contact the supplier about reconciliation.', 'Documented', { cents: paid - total, currency, label: 'Recorded excess payment' });
      if (paid !== null && scheduled > 0 && total > 0 && safe(paid + scheduled) !== null && paid + scheduled > total) issue('pending-excess', 'Scheduled payments could exceed the invoice',
        [`Invoice ${invoice.label} totals ${money(total, currency)}.`, `Settled ${money(paid, currency)} plus scheduled ${money(scheduled, currency)}.`], [invoice, ...cleared, ...queued], 'Ask the payment reviewer to verify the queue before releasing more funds.', 'Projected', { cents: Math.min(scheduled, paid + scheduled - total), currency, label: 'Additional projected excess' });
    }

    for (const charges of billedByOrder.values()) {
      const { order } = charges[0];
      const wanted = integer(order.fields.quantity);
      const billed = safe(charges.reduce((sum, entry) => sum + entry.billed, 0));
      if (charges.length > 1 && wanted !== null && billed !== null && charges.every(entry => entry.billed <= wanted) && billed > wanted) issue('cumulative-billed', 'Combined invoice quantities exceed the order',
        [`${order.label}${order.fields.sku ? ` · ${order.fields.sku}` : ''} lists ${wanted} units.`,
          `${charges.length} linked ${charges.some(entry => entry.invoice.lineNumber) ? 'invoice lines' : 'invoices'} bill ${billed} units in total.`,
          ...charges.map(entry => `${entry.invoice.label}: ${entry.billed} units.`)], [order, ...charges.map(entry => entry.invoice)], 'Check whether the invoices overlap and reconcile them against receipts or order amendments.');
    }

    for (const payment of payments) {
      const candidates = invoiceRefs.get(ref(payment.fields.invoiceId)) ?? [];
      const vendor = supplierKey(payment.fields.supplier);
      const matched = vendor ? candidates.some(invoice => supplierKey(invoice.fields.supplier) === vendor) : candidates.length === 1;
      if (!matched && (settled(payment.fields.status) || pending(payment.fields.status))) issue('unmatched-payment', 'Payment needs a matching invoice',
        [`${payment.label} references ${payment.fields.invoiceId}.`, candidates.length ? 'The invoice reference is ambiguous or belongs to another recorded supplier.' : 'No invoice with this reference is saved in the register.'],
        [payment, ...candidates], 'Verify the supplier and invoice reference against the bank or accounts-payable record.', 'Possible');
    }

    const invoiceAmounts = groupBy(invoices, item => {
      const total = amount(item.fields.total), currency = currencyOf(item.fields);
      return total > 0 && currency ? `${currency}:${total}` : '';
    });
    for (const group of invoiceAmounts.values()) {
      for (let i = 0; i < group.length; i += 1) for (const second of group.slice(i + 1)) {
        const first = group[i];
        const a = first.fields, b = second.fields;
        const dateA = date(a.date), dateB = date(b.date);
        if (dateA === null || dateB === null || Math.abs(dateA - dateB) > 3 * 864e5 || !a.supplier || !b.supplier) continue;
        const direct = supplierKey(a.supplier) === supplierKey(b.supplier);
        const similar = nameSimilarity(a.supplier, b.supplier) >= .62;
        if (!direct && !similar || a.orderId && b.orderId && ref(a.orderId) !== ref(b.orderId)) continue;
        link(first, second, 'Same amount, nearby dates and similar supplier names', 'Possible');
        issue('invoice-repeat', 'Two invoices may describe the same charge', [`${first.label} from ${a.supplier} and ${second.label} from ${b.supplier}.`, `Same total and dates within three days (${a.date}, ${b.date}).`], [first, second], 'Compare the source documents, line items and payment history before posting either copy.', 'Possible', { cents: amount(a.total), currency: currencyOf(a), label: 'Potential repeat charge' });
      }
    }

    for (const item of records.filter(record => ['quote', 'listing', 'packaging'].includes(record.type))) {
      const f = item.fields;
      const baseline = specsBySku.get(ref(f.sku));
      if (!baseline) {
        if (!f.sku && f.title) {
          const matches = [...specsBySku.values()].map(record => ({ record, score: nameSimilarity(f.title, record.fields.title) })).filter(entry => entry.score >= .62).sort((a, b) => b.score - a.score);
          const first = matches[0];
          if (first && (!matches[1] || first.score - matches[1].score > .15)) {
            link(item, first.record, 'Similar product descriptions', 'Possible');
            issue('possible-product', 'Confirm the product before comparing specifications', [`“${f.title}” resembles approved “${first.record.fields.title}”.`, 'An exact SKU is missing.'], [item, first.record], 'Verify the product, then add its SKU to this record.', 'Possible');
          }
        }
        continue;
      }
      link(item, baseline, 'SKU matches an approved specification');
      const affected = (ordersBySku.get(ref(f.sku)) ?? []).filter(order => !inactive(order.fields.status));
      affected.forEach(order => link(order, baseline, 'Item SKU'));
      const differences = specs.filter(key => baseline.fields[key] && f[key] && !globalThis.RelayEngine.compareValue(baseline.fields[key], f[key]));
      if (!differences.length) continue;
      const impactOrder = affected.length === 1 ? affected[0] : null;
      const quantity = impactOrder ? integer(impactOrder.fields.quantity) : null;
      const unit = impactOrder ? amount(impactOrder.fields.unitPrice) : null;
      const orderCurrency = impactOrder ? currencyOf(impactOrder.fields) : null;
      const cents = quantity > 0 && unit > 0 ? safe(quantity * unit) : null;
      issue(`spec-${item.type}`, `${types[item.type].name} conflicts with the approved specification`,
        [...differences.map(key => `${fieldLabels[key]} on ${f.sku}: approved “${baseline.fields[key]}”, record says “${f[key]}”.`), ...(affected.length ? [`${affected.length} open order line(s) reference the same SKU.`] : [])],
        [item, baseline, ...affected], item.type === 'quote' ? 'Ask the supplier for a compliant component or have engineering review the deviation.' : 'Correct the affected copy or proof and get the revised version approved before release.', 'Documented',
        cents !== null && orderCurrency ? { cents, currency: orderCurrency, label: 'Order value associated with the discrepancy' } : null);
    }

    for (const order of orders) {
      const spec = specsBySku.get(ref(order.fields.sku));
      if (spec) link(order, spec, 'Order SKU');
    }
    const listingBySku = groupBy(byType.get('listing') ?? [], item => ref(item.fields.sku));
    const proofBySku = groupBy(byType.get('packaging') ?? [], item => ref(item.fields.sku));
    for (const [sku, proofs] of proofBySku) {
      const listings = listingBySku.get(sku) ?? [];
      const orderLines = (ordersBySku.get(sku) ?? []).filter(order => !inactive(order.fields.status));
      const baseline = specsBySku.get(sku);
      for (const document of [...listings, ...proofs]) orderLines.forEach(order => link(order, document, 'Item SKU'));
      for (const proof of proofs) for (const listing of listings) {
        link(listing, proof, 'Identical item SKU');
        const differences = specs.filter(key => !baseline?.fields[key] && proof.fields[key] && listing.fields[key] && !globalThis.RelayEngine.compareValue(listing.fields[key], proof.fields[key]));
        if (differences.length) issue('copy-proof-conflict', 'Product listing and packaging proof disagree',
          differences.map(key => `${fieldLabels[key]}: listing “${listing.fields[key]}”, proof “${proof.fields[key]}”.`), [listing, proof, ...orderLines],
          'Have the product owner confirm the correct value, then update the listing and proof before release.');
      }
    }
    for (const [sku, listings] of listingBySku) if (!proofBySku.has(sku)) {
      for (const order of (ordersBySku.get(sku) ?? []).filter(item => !inactive(item.fields.status))) {
        listings.forEach(listing => link(order, listing, 'Item SKU'));
      }
    }
    const receivingByOrder = reconcileReceipts(byType.get('receipt') ?? [], orders, invoiceRows, link, issue);
    const rank = { Documented: 0, Projected: 1, Possible: 2 };
    issues.sort((a, b) => Number(Boolean(a.decision)) - Number(Boolean(b.decision)) || rank[a.certainty] - rank[b.certainty] || Number(Boolean(b.exposure)) - Number(Boolean(a.exposure)) || b.recurrence - a.recurrence || a.title.localeCompare(b.title));
    return { links: [...links.values()], issues, specsBySku, receivingByOrder };
  }

  globalThis.RelayImpact = Object.freeze({ normalize, ref, supplierKey, date, amount, money, integer, types, fieldLabels, specs, missing, makeRecord,
    scenario, costFor, assess, approvedSpecs, currencyOf, declaredCurrency, arrival, invoiceDetails, invoiceLineKeys });
})();
