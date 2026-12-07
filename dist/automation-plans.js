(() => {
  'use strict';

  const core = globalThis.RelayImpact;
  const { compareValue } = globalThis.RelayEngine;
  const day = 864e5;
  const review = 'Review required';
  const approvalFields = ['voltage', 'current', 'connector', 'width', 'weight', 'cable', 'pack', 'barcode', 'warning', 'country'];
  const closedStatuses = new Set(['closed', 'completed', 'delivered', 'expired', 'reversed', 'cancelled', 'canceled', 'fulfilled', 'rejected', 'used', 'void', 'withdrawn']);
  const paymentIssues = new Set(['paid-excess', 'payment-currency', 'pending-excess']);
  const currencyPatterns = {
    INR: /(?:^|[^a-z])INR(?=[^a-z]|$)|₹|\bRs\.?\s*\d/i,
    USD: /(?:^|[^a-z])USD(?=[^a-z]|$)|\$/i,
    EUR: /(?:^|[^a-z])EUR(?=[^a-z]|$)|€/i,
    GBP: /(?:^|[^a-z])GBP(?=[^a-z]|$)|£/i
  };

  const localDate = () => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
  };
  const visibleDate = value => new Date(value).toISOString().slice(0, 10);
  const active = record => !closedStatuses.has(core.normalize(record.fields.status));
  const label = record => record.label || record.fields.orderId || record.id;
  const count = (value, singular, plural = `${singular}s`) => `${value} ${value === 1 ? singular : plural}`;

  function prioritise(issue, records, today) {
    const due = issue.ids.map(id => records.get(id)).filter(record => record?.type === 'order' && active(record))
      .map(record => core.date(record.fields.due)).filter(value => value !== null);
    const nextDue = due.length ? Math.min(...due) : null;
    const near = nextDue !== null && nextDue <= today + 3 * day;
    if (paymentIssues.has(issue.kind)) return { level: 0, priority: 'Urgent', reason: 'Review payment reconciliation before releasing funds.' };
    if (near) return { level: 1, priority: 'High', reason: nextDue < today ? 'A linked order is overdue.' : `A linked order is due ${visibleDate(nextDue)}.` };
    if (issue.recurrence > 0) return { level: 1, priority: 'High', reason: `${count(issue.recurrence, 'prior confirmed occurrence')} of this pattern.` };
    if (issue.certainty === 'Documented') return { level: 1, priority: 'High', reason: 'The saved records contain a documented discrepancy.' };
    return { level: 2, priority: 'Routine', reason: issue.certainty === 'Projected' ? 'Confirm the assumptions before acting on this projection.' : 'Verify the relationship against the source records.' };
  }

  function followUps(issues, byId, today) {
    return issues.filter(issue => !issue.decision).map(issue => {
      const { level, priority, reason } = prioritise(issue, byId, today);
      return {
        id: issue.id, kind: issue.kind, title: issue.title, action: issue.action, certainty: issue.certainty,
        exposure: issue.exposure, evidence: issue.evidence, ids: issue.ids, recordIds: issue.ids, priority, reason, level
      };
    }).sort((a, b) => a.level - b.level || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
      .map(({ level, ...item }) => item);
  }

  function declaredCurrency(fields) {
    const source = [fields.currency, fields.total, fields.unitPrice, fields.fees].filter(Boolean).join(' ');
    const explicit = String(fields.currency ?? '').trim().toUpperCase();
    const found = Object.keys(currencyPatterns).filter(code => currencyPatterns[code].test(source));
    if (found.length > 1 || explicit && !Object.hasOwn(currencyPatterns, explicit)) return null;
    return found[0];
  }

  function matchingQuotes(order, candidates, lineCount) {
    const sku = core.ref(order.fields.sku);
    return candidates.filter(quote => {
      const quotedSku = core.ref(quote.fields.sku);
      return sku && quotedSku ? sku === quotedSku : lineCount === 1;
    });
  }

  function testQuote(order, quote, baseline, quantity, today, currency) {
    const goods = quote.fields;
    const reasons = [];
    const quotedDate = core.date(goods.date);
    if (quotedDate === null || quotedDate > core.date(today)) reasons.push('quote date needs verification');
    const quoteCurrency = declaredCurrency(goods);
    const scenarioQuote = quoteCurrency ? { ...quote, fields: { ...goods, currency: quoteCurrency } } : quote;
    const terms = core.scenario(order, scenarioQuote, scenarioQuote, quantity, today);
    if (terms.quote.shortage === null) reasons.push('availability missing');
    else if (terms.quote.shortage > 0) reasons.push(`${count(terms.quote.shortage, 'unit')} short`);
    if (terms.quote.daysLate === null) reasons.push('delivery date unavailable');
    else if (terms.quote.daysLate > 0) reasons.push(`${count(terms.quote.daysLate, 'day')} late`);
    if (quoteCurrency === null || !terms.first) reasons.push('unit price, shipping fee or currency needs verification');
    else if (currency && terms.first.currency !== currency) reasons.push(`currency differs from the order (${terms.first.currency})`);
    const required = approvalFields.filter(key => baseline?.fields[key]);
    const matched = [];
    const missing = [];
    const differences = [];
    for (const key of required) {
      if (!goods[key]) missing.push(core.fieldLabels[key]);
      else if (compareValue(baseline.fields[key], goods[key])) matched.push(core.fieldLabels[key]);
      else differences.push(core.fieldLabels[key]);
    }
    if (differences.length) reasons.push(`does not match approved ${differences.join(', ').toLowerCase()}`);
    return { quote, reasons, matched, missing, cost: terms.first, quotedDate, available: core.integer(goods.available) };
  }

  function supplierRecommendation(order, quotes, baseline, today) {
    const f = order.fields;
    const quantity = core.integer(f.quantity);
    const currency = declaredCurrency(f);
    const title = `${label(order)}${f.sku ? ` · ${f.sku}` : ''}`;
    const id = `supplier:${order.id}`;
    const due = core.date(f.due);
    const requirements = [];
    if (!quantity) requirements.push('Record the required quantity.');
    if (due === null) requirements.push('Record the order due date.');
    if (currency === null) requirements.push('Verify the order currency.');
    if (requirements.length || !quotes.length) {
      return { id, kind: 'supplier', title: `${title} · Prepare a quote comparison`,
        summary: 'A supplier selection needs more information.', reasons: requirements.concat(quotes.length ? [] : ['Add a supplier quote linked to this purchase order and SKU.']),
        recordIds: [order.id], review, orderId: order.id, proposal: 'Clarify', due: f.due || null };
    }

    const tested = quotes.map(quote => testQuote(order, quote, baseline, quantity, today, currency));
    const eligible = tested.filter(candidate => !candidate.reasons.length);
    const reasons = tested.filter(candidate => candidate.reasons.length).slice(0, 5)
      .map(candidate => `${candidate.quote.fields.supplier} · ${candidate.reasons.join(', ')}.`);
    const shortlistedCurrencies = new Set(eligible.map(candidate => candidate.cost.currency));
    if (!eligible.length || shortlistedCurrencies.size > 1) {
      return { id, kind: 'supplier', title: `${title} · Verify supplier options`,
        summary: !eligible.length ? 'The available quotes need clarification before selection.' : 'Eligible quotes use different currencies.',
        reasons: shortlistedCurrencies.size > 1 ? ['Confirm the comparison currency or request like-for-like quotes.', ...reasons] : reasons,
        recordIds: [order.id, ...quotes.map(quote => quote.id)], review, orderId: order.id, proposal: 'Clarify', due: f.due };
    }

    eligible.sort((a, b) => b.matched.length - a.matched.length || a.cost.cents - b.cost.cents || b.quotedDate - a.quotedDate || a.quote.id.localeCompare(b.quote.id));
    const preferred = eligible[0];
    const sameEvidence = eligible.filter(candidate => candidate.matched.length === preferred.matched.length);
    const landed = core.money(preferred.cost.cents, preferred.cost.currency);
    const detail = [
      `${count(quantity, 'unit')} needed and ${preferred.available} available on the recorded quote. Estimated delivery meets ${visibleDate(due)} when ordered ${today}.`,
      `${landed} delivered for ${count(quantity, 'unit')} using quoted prices and fees. ${sameEvidence.length > 1 ? `Lowest cost among ${count(sameEvidence.length, 'eligible quote')} with equivalent specification coverage.` : 'Best-ranked quote on the recorded evidence.'}`
    ];
    if (preferred.matched.length) detail.push(`Approved fields matched: ${preferred.matched.join(', ')}.`);
    if (preferred.missing.length) detail.push(`Ask the supplier to confirm: ${preferred.missing.join(', ')}.`);
    if (!baseline || (!preferred.matched.length && !preferred.missing.length)) detail.push('Check technical compatibility against an approved specification before ordering.');
    if (declaredCurrency(preferred.quote.fields) === undefined) detail.push('The quote has no currency label. Relay uses INR for the estimate.');
    detail.push('Confirm quote validity and stock with the supplier. Local holidays are outside the delivery estimate.', ...reasons);
    return {
      id, kind: 'supplier', title: `${title} · ${preferred.quote.fields.supplier}`,
      summary: `${landed} delivered · ${count(quantity, 'unit')} · estimated within due date`,
      reasons: detail, recordIds: [...new Set([order.id, preferred.quote.id, ...(baseline ? [baseline.id] : []), ...tested.map(candidate => candidate.quote.id)])],
      review, orderId: order.id, quoteId: preferred.quote.id, proposal: 'Shortlist', due: f.due,
      cost: preferred.cost, quantity, supplier: preferred.quote.fields.supplier, specFieldsMatched: preferred.matched, specFieldsMissing: preferred.missing
    };
  }

  function offcutRecommendation(records, events, orders, today, through, kerf) {
    const stocks = records.filter(record => record.type === 'material' && active(record));
    const eligibleOrders = orders.filter(order => {
      const due = core.date(order.fields.due);
      return due !== null && due >= core.date(today) && due <= core.date(through);
    });
    if (!stocks.length || !eligibleOrders.length) return null;
    const specs = records.filter(record => record.type === 'spec');
    const plan = core.planMaterials([...eligibleOrders, ...stocks, ...specs], events, today, through, String(kerf));
    const output = plan.output;
    const pieces = output?.metrics?.find(([key]) => key === 'Pieces allocated')?.[1] ?? 0;
    const material = output?.metrics?.find(([key]) => key === 'Material reused')?.[1];
    const allocated = output?.data?.rows?.filter(row => row[3] !== 'Unused') ?? [];
    const notes = [
      ...(plan.error ? [plan.error] : []),
      ...(output?.status === 'Needs input' ? [output.summary] : []),
      ...(output?.findings ?? []).slice(0, 7).map(item => item.detail),
      ...(plan.missingOrders?.length ? [`Missing dimensions or material for ${plan.missingOrders.slice(0, 6).join(', ')}.`] : []),
      `Planning window ${today} to ${through} with ${kerf} mm saw loss. Confirm usable stock and approve the plan before cutting.`
    ];
    return {
      id: 'offcut:upcoming-orders', kind: 'offcut', title: 'Offcuts for upcoming orders',
      summary: pieces > 0 ? `${material} reusable · ${count(pieces, 'piece')} allocated` : 'Check stock and order dimensions before planning cuts.',
      reasons: notes, recordIds: [...eligibleOrders, ...stocks].map(record => record.id),
      review, proposal: pieces > 0 ? 'Plan cuts' : 'Clarify', through, kerf,
      metrics: output?.metrics ?? [], allocation: { columns: output?.data?.columns ?? [], rows: allocated.slice(0, 20), totalRows: allocated.length }
    };
  }

  /**
   * Compute review-only proposals from a workspace snapshot without changing records.
   * `today` can be supplied for a reproducible date. Counts include rows outside the preview cap.
   */
  function build(file, options = {}) {
    const records = file?.records ?? [];
    const events = file?.events ?? [];
    const start = core.date(options.today) ?? core.date(localDate());
    const today = visibleDate(start);
    const horizon = Number.isInteger(options.horizonDays) && options.horizonDays >= 1 && options.horizonDays <= 180 ? options.horizonDays : 30;
    const max = Number.isInteger(options.maxResults) && options.maxResults >= 1 && options.maxResults <= 100 ? options.maxResults : 12;
    const through = visibleDate(start + horizon * day);
    const kerf = Number.isFinite(options.kerf) && options.kerf >= 0 ? options.kerf : 3;
    const assessment = options.assessment ?? core.assess(records, events, file?.decisions ?? {}, file?.reviewHistory ?? []);
    const issues = followUps(assessment.issues, new Map(records.map(record => [record.id, record])), start);
    const orders = records.filter(record => record.type === 'order' && active(record));
    const orderCounts = new Map();
    const byOrder = new Map();
    for (const { fields } of records.filter(record => record.type === 'order')) {
      const po = core.ref(fields.orderId);
      orderCounts.set(po, (orderCounts.get(po) ?? 0) + 1);
    }
    for (const quote of records.filter(record => record.type === 'quote' && active(record))) {
      const po = core.ref(quote.fields.orderId);
      if (!po) continue;
      if (!byOrder.has(po)) byOrder.set(po, []);
      byOrder.get(po).push(quote);
    }
    const supplier = orders.filter(order => {
      const due = core.date(order.fields.due);
      return core.ref(order.fields.orderId) && (due === null || (due >= start && due <= start + horizon * day));
    }).sort((a, b) => (core.date(a.fields.due) ?? Infinity) - (core.date(b.fields.due) ?? Infinity) || a.id.localeCompare(b.id))
      .map(order => {
        const po = core.ref(order.fields.orderId);
        return supplierRecommendation(order, matchingQuotes(order, byOrder.get(po) ?? [], orderCounts.get(po)), assessment.specsBySku.get(core.ref(order.fields.sku)), today);
      });
    const offcut = offcutRecommendation(records, events, orders, today, through, kerf);
    return { generatedFor: today, issues: issues.slice(0, max), recommendations: [...supplier.slice(0, max), ...(offcut ? [offcut] : [])],
      counts: { issues: issues.length, supplier: supplier.length, offcut: Number(Boolean(offcut)) } };
  }

  globalThis.RelayAutomationPlans = Object.freeze({ build });
})();
