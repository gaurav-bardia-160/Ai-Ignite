(() => {
  'use strict';
  const core = globalThis.RelayImpact;
  const maxQuotes = 24;
  const day = 864e5;
  const closed = new Set(['closed', 'completed', 'delivered', 'expired', 'reversed', 'cancelled', 'canceled', 'fulfilled', 'rejected', 'used', 'void', 'withdrawn', 'superseded']);
  const provisionalQuotes = new Set(['draft', 'indicative', 'pending', 'pending approval']);
  const active = record => !closed.has(core.normalize(record.fields.status));
  const dateLabel = date => new Date(date).toISOString().slice(0, 10);
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function inspect(order, quote, baseline, quantity, start, due, currency, allowUnspecifiedSku) {
    const f = quote.fields;
    const blockers = [];
    const orderSku = core.ref(order.fields.sku);
    const sku = core.ref(f.sku);
    const inferredItem = !sku || !orderSku;
    const supplier = core.supplierKey(f.supplier);
    if (core.ref(f.orderId) !== core.ref(order.fields.orderId) || (inferredItem ? !allowUnspecifiedSku : sku !== orderSku)) blockers.push('purchase order or SKU needs verification');
    if (!supplier) blockers.push('supplier name needs verification');
    if (!active(quote) || provisionalQuotes.has(core.normalize(f.status))) blockers.push(`quote status is ${f.status}`);

    const dated = core.date(f.date);
    const expiry = core.date(f.validThrough);
    if (dated === null || dated > start) blockers.push('quote date needs verification');
    if (f.validThrough && (expiry === null || dated !== null && expiry < dated)) blockers.push('validity date needs verification');
    else if (expiry !== null && expiry < start) blockers.push(`quote expired ${dateLabel(expiry)}`);

    const available = core.integer(f.available);
    const minimum = f.minQuantity ? core.integer(f.minQuantity) : 1;
    if (available === null) blockers.push('availability missing');
    else if (available === 0) blockers.push('no stock available');
    if (!minimum || available !== null && minimum > available) blockers.push('minimum order quantity exceeds stock or needs verification');
    else if (minimum > quantity) blockers.push(`minimum order of ${count(minimum, 'unit')} exceeds demand`);
    const delivery = core.arrival(start, f.leadDays);
    if (!delivery) blockers.push('delivery date unavailable');
    else if (delivery.at > due) blockers.push(`${count(Math.ceil((delivery.at - due) / day), 'day')} late`);
    const unit = core.amount(f.unitPrice), fees = core.amount(f.fees);
    const declared = core.declaredCurrency(f);
    const quoteCurrency = declared === undefined ? 'INR' : declared;
    if (unit === null || unit < 0 || fees === null || fees < 0 || !quoteCurrency) blockers.push('unit price, freight or currency needs verification');
    else if (currency && quoteCurrency !== currency) blockers.push(`currency differs from the order (${quoteCurrency})`);

    const matched = [], missing = [], differences = [];
    for (const key of core.specs.filter(key => baseline?.fields[key])) {
      const label = core.fieldLabels[key];
      if (!f[key]) missing.push(label);
      else if (globalThis.RelayEngine.compareValue(baseline.fields[key], f[key])) matched.push(label);
      else differences.push(label);
    }
    if (differences.length) blockers.push(`does not match approved ${differences.join(', ').toLowerCase()}`);
    const caveats = [];
    if (missing.length) caveats.push(`Confirm ${missing.join(', ')}`);
    if (inferredItem) caveats.push('Confirm the item code');
    if (declared === undefined) caveats.push('INR assumed for unlabelled prices');
    if (!f.validThrough) caveats.push('Confirm quote validity');
    return { quote, supplier, available, minimum, blocked: blockers, matched, missing, caveats, inferredItem, unit, fees,
      dated, eta: delivery ? dateLabel(delivery.at) : null, currency: quoteCurrency, evidenceGaps: missing.length + Number(inferredItem) };
  }

  function optimise(offers, quantity, limit) {
    let best = null, single = null;
    let bestRank, singleRank;
    const selected = [];
    const suppliers = new Set();
    // For each feasible set of quotes, charge each freight fee once and place the minimum lots first.
    // Then allocate the remaining units in order of evidence coverage and unit price.
    function evaluate(remaining) {
      const allocations = [];
      let cents = 0n, gaps = 0n;
      for (const candidate of selected) {
        const extra = Math.min(remaining, candidate.available - candidate.minimum);
        const units = candidate.minimum + extra;
        remaining -= extra;
        const subtotal = BigInt(candidate.unit) * BigInt(units) + BigInt(candidate.fees);
        cents += subtotal;
        gaps += BigInt(units) * BigInt(candidate.evidenceGaps);
        allocations.push({ ...candidate, units, cost: Number(subtotal) });
      }
      if (remaining || cents > BigInt(Number.MAX_SAFE_INTEGER)) return;
      const count = allocations.length;
      const better = rank => !rank || gaps < rank.gaps || gaps === rank.gaps && (cents < rank.cents || cents === rank.cents && count < rank.count);
      const result = { allocations, cost: { cents: Number(cents), currency: offers[0].currency } };
      if (count === 1 && better(singleRank)) { single = result; singleRank = { gaps, cents, count }; }
      if (better(bestRank)) { best = result; bestRank = { gaps, cents, count }; }
    }
    function search(from, remainingMinimum, remainingCapacity) {
      if (remainingCapacity === 0) evaluate(remainingMinimum);
      if (selected.length === limit || !remainingMinimum) return;
      for (let i = from; i < offers.length; i++) {
        const offer = offers[i];
        if (suppliers.has(offer.supplier) || offer.minimum > remainingMinimum) continue;
        if (selected.length && (offer.inferredItem || selected[0].inferredItem)) continue;
        selected.push(offer);
        suppliers.add(offer.supplier);
        search(i + 1, remainingMinimum - offer.minimum, Math.max(0, remainingCapacity - offer.available));
        suppliers.delete(offer.supplier);
        selected.pop();
      }
    }
    search(0, quantity, quantity);
    const saving = best && single && best.allocations.length > 1 && bestRank.gaps === singleRank.gaps ? single.cost.cents - best.cost.cents : null;
    return { best, single, saving };
  }

  function solve(order, quotes, baseline, options = {}) {
    const quantity = core.integer(options.quantity ?? order?.fields.quantity);
    const start = core.date(options.start), due = core.date(order?.fields.due);
    const currency = core.declaredCurrency(order?.fields ?? {});
    const limit = [1, 2, 3].includes(options.limit) ? options.limit : 2;
    const problems = [];
    if (!core.ref(order?.fields.orderId)) problems.push('Record the purchase order reference.');
    if (!quantity) problems.push('Record a positive whole quantity.');
    if (due === null) problems.push('Record a valid order due date.');
    if (start === null) problems.push('Enter a valid placement date.');
    if (due !== null && start !== null && start > due) problems.push('Placement date falls after the order due date.');
    if (currency === null) problems.push('Verify the order currency.');
    const hasBaseline = core.specs.some(key => baseline?.fields[key]);
    const report = { quantity, limit, best: null, single: null, saving: null, contribution: null, offers: [], problems, hasBaseline };
    if (problems.length) return report;
    const offers = quotes.map(quote => inspect(order, quote, baseline, quantity, start, due, currency, options.allowUnspecifiedSku));
    report.offers = offers;
    const eligible = offers.filter(offer => !offer.blocked.length);
    if (!eligible.length) {
      problems.push(quotes.length ? 'Verify the quote terms shown below before selecting a supplier.' : 'Add a supplier quote linked to this purchase order and SKU.');
      return report;
    }
    if (new Set(eligible.map(offer => offer.currency)).size > 1) {
      problems.push('Eligible quotes use different currencies. Confirm the order currency or select like-for-like quotes.');
      return report;
    }
    if (limit > 1 && eligible.length > maxQuotes) {
      problems.push(`Select up to ${maxQuotes} eligible quotes to compare split allocations.`);
      return report;
    }
    eligible.sort((a, b) => a.evidenceGaps - b.evidenceGaps || a.unit - b.unit || b.dated - a.dated || a.quote.id.localeCompare(b.quote.id));
    Object.assign(report, optimise(eligible, quantity, limit));
    if (!report.best) problems.push(`No allocation covers all ${count(quantity, 'unit')} within the selected supplier limit, minimum lots, stock, delivery and cost constraints.`);
    else {
      const price = core.amount(order.fields.unitPrice);
      const proceeds = price * quantity;
      const planCurrency = report.best.cost.currency;
      if (price !== null && price >= 0 && Number.isSafeInteger(proceeds) && core.currencyOf(order.fields) === planCurrency) {
        report.contribution = { cents: proceeds - report.best.cost.cents, currency: planCurrency };
      }
    }
    return report;
  }

  globalThis.RelaySourcing = Object.freeze({ solve, active, maxQuotes });
})();
