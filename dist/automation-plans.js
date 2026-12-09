(() => {
  'use strict';

  const core = globalThis.RelayImpact;
  const sourcing = globalThis.RelaySourcing;
  const actions = globalThis.RelayActions;
  const day = 864e5;
  const review = 'Review required';
  const dateLabel = value => new Date(value).toISOString().slice(0, 10);
  const count = (value, singular) => value + ' ' + singular + (value === 1 ? '' : 's');

  function matchingQuotes(order, candidates, lineCount) {
    const sku = core.ref(order.fields.sku);
    return candidates.filter(quote => {
      const item = core.ref(quote.fields.sku);
      return sku && item ? sku === item : lineCount === 1;
    });
  }

  function supplierRecommendation(order, quotes, baseline, today, lineCount, history) {
    const f = order.fields;
    const title = [order.label || f.orderId, f.sku].filter(Boolean).join(' · ');
    const recordIds = [...new Set([order.id, ...quotes.map(quote => quote.id), ...(baseline ? [baseline.id] : [])])];
    const common = { id: 'supplier:' + order.id, kind: 'supplier', recordIds, review, orderId: order.id, due: f.due || null };
    const result = sourcing.solve(order, quotes, baseline, { start: today, allowUnspecifiedSku: lineCount === 1 });
    const chosen = new Set(result.best?.allocations.map(offer => offer.quote.id) ?? []);
    const reasons = result.offers.filter(offer => !chosen.has(offer.quote.id)).flatMap(offer => {
      const blockers = [...offer.blocked];
      if (offer.available !== null && offer.available < result.quantity) blockers.push(count(result.quantity - offer.available, 'unit') + ' short on its own');
      return blockers.length ? [offer.quote.fields.supplier + ' · ' + blockers.join(', ') + '.'] : [];
    }).slice(0, 5);
    if (!result.best) {
      return { ...common, title: title + ' · Verify supplier options', summary: result.problems[0],
        reasons: [...result.problems, ...reasons], proposal: 'Clarify' };
    }

    const { allocations, cost } = result.best;
    const landed = core.money(cost.cents, cost.currency);
    const units = count(result.quantity, 'unit');
    const split = allocations.length > 1;
    const due = dateLabel(core.date(f.due));
    const detail = [landed + ' estimated delivered for ' + units + ' when placed ' + today + ', due ' + due + '.'];
    if (result.saving > 0) detail.push(core.money(result.saving, cost.currency) + ' below the best single supplier with equivalent specification coverage.');
    else if (split && !result.single) detail.push('The selected quotes cover the order together within the stated terms.');
    for (const allocation of allocations) {
      const supplier = allocation.quote.fields.supplier;
      detail.push(supplier + ' (' + allocation.quote.label + ') · ' + count(allocation.units, 'unit') + ' · ' +
        core.money(allocation.cost, cost.currency) + ' including freight · estimated ' + allocation.eta + '.');
      if (allocation.matched.length) detail.push(supplier + ' matches approved ' + allocation.matched.join(', ') + '.');
      if (allocation.caveats.length) detail.push(supplier + ' · ' + allocation.caveats.join(' · ') + '.');
      const prior = history?.get(core.supplierKey(supplier));
      if (prior) {
        const missing = prior.deliveries.filter(delivery => delivery.status === 'Past due · acceptance unrecorded');
        const late = prior.deliveries.filter(delivery => delivery.status === 'First acceptance late');
        if (missing.length || late.length) detail.push(supplier + ' · ' + count(missing.length, 'past-due line') + ' without recorded acceptance and ' +
          count(late.length, 'late first acceptance') + ' against written dates. Review Supplier evidence before committing.');
        for (const evidence of [...missing, ...late].slice(0, 5)) recordIds.push(evidence.order.id, evidence.quotation.id, ...(evidence.first ? [evidence.first.id] : []));
      }
    }
    if (!result.hasBaseline) detail.push('Confirm compatibility against an approved specification before ordering.');
    detail.push('Confirm stock and delivery with the suppliers. Business-day estimates exclude weekends and use no holiday calendar.', ...reasons);
    const preferred = allocations[0];
    return { ...common, recordIds: [...new Set(recordIds)], title: title + ' · ' + (split ? 'Split across ' + count(allocations.length, 'supplier') : preferred.quote.fields.supplier),
      summary: landed + ' delivered · ' + units + ' · estimated within due date', reasons: detail, proposal: split ? 'Split allocation' : 'Shortlist',
      cost, quantity: result.quantity, ...(split ? {
        allocations: allocations.map(offer => ({ quoteId: offer.quote.id, supplier: offer.quote.fields.supplier, units: offer.units, cents: offer.cost, delivery: offer.eta }))
      } : { quoteId: preferred.quote.id, supplier: preferred.quote.fields.supplier, specFieldsMatched: preferred.matched, specFieldsMissing: preferred.missing }) };
  }

  // Generate review-only proposals from the current workspace snapshot.
  function build(file, options = {}) {
    const records = file?.records ?? [];
    const events = file?.events ?? [];
    const start = core.date(options.today) ?? core.date(actions.today());
    const today = dateLabel(start);
    const horizon = Number.isInteger(options.horizonDays) && options.horizonDays >= 1 && options.horizonDays <= 180 ? options.horizonDays : 30;
    const max = Number.isInteger(options.maxResults) && options.maxResults >= 1 && options.maxResults <= 100 ? options.maxResults : 12;
    const assessment = options.assessment ?? core.assess(records, events, file?.decisions ?? {}, file?.reviewHistory ?? []);
    const history = globalThis.RelaySuppliers?.build({ ...file, records }, { date: today, assessment });
    const issues = actions.build({ ...file, records }, { assessment, date: today }).filter(row => !row.cleared && !row.issue.decision)
      .map(({ issue, priority, reason }) => ({ id: issue.id, kind: issue.kind, title: issue.title, action: issue.action, certainty: issue.certainty,
        exposure: issue.exposure, evidence: issue.evidence, ids: issue.ids, recordIds: issue.ids, priority, reason }));
    const orderCounts = new Map(), byOrder = new Map();
    const orders = [];
    for (const record of records) {
      const po = core.ref(record.fields.orderId);
      if (record.type === 'order') {
        orderCounts.set(po, (orderCounts.get(po) ?? 0) + 1);
        if (sourcing.active(record)) orders.push(record);
      } else if (record.type === 'quote' && po) {
        if (!byOrder.has(po)) byOrder.set(po, []);
        byOrder.get(po).push(record);
      }
    }
    const supplier = orders.filter(order => {
      const due = core.date(order.fields.due);
      return core.ref(order.fields.orderId) && (due === null || (due >= start && due <= start + horizon * day));
    }).sort((a, b) => (core.date(a.fields.due) ?? Infinity) - (core.date(b.fields.due) ?? Infinity) || a.id.localeCompare(b.id))
      .map(order => {
        const po = core.ref(order.fields.orderId), lines = orderCounts.get(po);
        return supplierRecommendation(order, matchingQuotes(order, byOrder.get(po) ?? [], lines), assessment.specsBySku.get(core.ref(order.fields.sku)), today, lines, history);
      });
    return { generatedFor: today, issues: issues.slice(0, max), recommendations: supplier.slice(0, max),
      counts: { issues: issues.length, supplier: supplier.length } };
  }

  globalThis.RelayAutomationPlans = Object.freeze({ build });
})();
