(() => {
  'use strict';
  const core = globalThis.RelayImpact;
  const paidStatuses = new Set(['paid', 'settled', 'cleared', 'completed']);

  function group(records, type) {
    return records.filter(record => record.type === type);
  }

  function ledger(invoices, payments, neighbours) {
    const shown = new Map();
    for (const invoice of invoices) {
      const currency = core.currencyOf(invoice.fields);
      const total = core.amount(invoice.fields.total);
      if (!currency || total === null || total < 0) continue;
      const linked = neighbours.get(invoice.id) ?? new Set();
      const settled = payments.filter(record => linked.has(record.id) && paidStatuses.has(core.normalize(record.fields.status)) && core.currencyOf(record.fields) === currency);
      const amounts = settled.map(record => core.amount(record.fields.amount)).filter(value => value > 0);
      const paid = amounts.reduce((sum, value) => sum + value, 0);
      const entry = shown.get(currency) ?? { currency, invoiced: 0, paid: 0, open: 0, excess: 0 };
      entry.invoiced += total;
      entry.paid += paid;
      entry.open += Math.max(0, total - paid);
      entry.excess += Math.max(0, paid - total);
      shown.set(currency, entry);
    }
    return [...shown.values()].filter(entry => [entry.invoiced, entry.paid, entry.open, entry.excess].every(Number.isSafeInteger));
  }

  function build(file, assessment = core.assess(file.records, file.events, file.decisions, file.reviewHistory)) {
    const records = file.records;
    const byId = new Map(records.map(record => [record.id, record]));
    const neighbours = new Map();
    for (const { a, b, confidence } of assessment.links) {
      if (confidence !== 'Matched') continue;
      if (!neighbours.has(a)) neighbours.set(a, new Set());
      if (!neighbours.has(b)) neighbours.set(b, new Set());
      neighbours.get(a).add(b);
      neighbours.get(b).add(a);
    }
    const lookup = ids => [...(ids ?? [])].map(id => byId.get(id)).filter(Boolean);
    const openIssues = assessment.issues.filter(item => !item.decision);
    return group(records, 'order').map(order => {
      const directly = lookup(neighbours.get(order.id));
      const invoices = group(directly, 'invoice');
      const sharedInvoices = invoices.filter(record => {
        const details = core.invoiceDetails(record);
        return details.expanded && (details.errors.length || details.rows.some(row =>
          core.ref(row.fields.orderId) !== core.ref(order.fields.orderId) || core.ref(row.fields.sku) !== core.ref(order.fields.sku)));
      });
      const receipts = group(directly, 'receipt');
      const quotes = group(directly, 'quote');
      const approved = assessment.specsBySku.get(core.ref(order.fields.sku));
      const listings = group(directly, 'listing');
      const proofs = group(directly, 'packaging');
      const payments = lookup(new Set(invoices.flatMap(invoice => [...(neighbours.get(invoice.id) ?? [])]))).filter(record => record.type === 'payment');
      const scope = new Set([order, ...invoices, ...receipts, ...quotes, ...payments, ...listings, ...proofs, approved].filter(Boolean).map(record => record.id));
      const lineSpecific = new Set(['receipt-billing-gap', 'receipt-data', 'excess-billed', 'cumulative-billed']);
      const findings = openIssues.filter(item => item.ids.some(id => scope.has(id)) &&
        (!lineSpecific.has(item.kind) || !item.ids.some(id => byId.get(id)?.type === 'order') || item.ids.includes(order.id)));
      const forStage = types => findings.filter(item => item.ids.some(id => types.includes(byId.get(id)?.type)));
      const stage = (title, collected, gaps, issues = []) => ({ title, collected, gaps, issues,
        status: issues.length ? 'Review needed' : gaps.length ? 'Awaiting records' : 'Evidence in place' });
      const orderGaps = [['Customer', order.fields.customer], ['SKU', core.ref(order.fields.sku)], ['Positive quantity', core.integer(order.fields.quantity) > 0], ['Valid due date', core.date(order.fields.due) !== null]]
        .filter(([, value]) => !value).map(([label]) => label);
      const stages = [
        stage('Customer order', [order], orderGaps),
        stage('Supplier quotes', quotes, quotes.length ? [] : ['Quote linked to this order line'], forStage(['quote'])),
        stage('Invoice and payments', [...invoices, ...payments], invoices.length ? payments.length ? [] : ['Payment evidence linked to the invoice'] : ['Invoice linked to this order line'], forStage(['invoice', 'payment'])),
        stage('Product listing and packaging', [approved, ...listings, ...proofs].filter(Boolean),
          [!approved && 'Approved specification', !listings.length && 'Product listing', !proofs.length && 'Packaging proof'].filter(Boolean),
          forStage(['spec', 'listing', 'packaging']))
      ];
      const closed = ['closed', 'delivered', 'fulfilled', 'cancelled', 'canceled'].includes(core.normalize(order.fields.status));
      const status = closed ? 'Closed' : findings.length ? 'Review needed' : stages.some(item => item.gaps.length) ? 'Awaiting records' : 'Ready for sign-off';
      const scopedInvoices = invoices.filter(record => !sharedInvoices.includes(record));
      return { order, stages, findings, status, receipts, sharedInvoices, receiving: assessment.receivingByOrder.get(order.id) ?? [],
        ledger: ledger(scopedInvoices, payments, neighbours) };
    }).sort((a, b) => Number(a.status === 'Closed') - Number(b.status === 'Closed') || (core.date(a.order.fields.due) ?? Infinity) - (core.date(b.order.fields.due) ?? Infinity) || a.order.label.localeCompare(b.order.label));
  }

  globalThis.RelayOrderDesk = Object.freeze({ build });
})();
