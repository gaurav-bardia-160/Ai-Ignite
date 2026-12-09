(() => {
  'use strict';
  const core = globalThis.RelayImpact;
  const key = record => core.supplierKey(record.fields.supplier);
  const line = record => [core.ref(record.fields.orderId), core.ref(record.fields.sku)].join('|');
  const orderLine = record => core.ref(record.fields.orderId) && core.ref(record.fields.sku);
  const iso = date => new Date(date).toISOString().slice(0, 10);
  const group = (rows, by) => {
    const output = new Map();
    for (const row of rows) {
      const id = by(row);
      if (!id) continue;
      const entries = output.get(id) ?? [];
      entries.push(row);
      output.set(id, entries);
    }
    return output;
  };

  function deliveryEvents(file, records, today, liveOrders) {
    const quotes = group(records.filter(row => row.type === 'quote' && orderLine(row) &&
      globalThis.RelayFirewall.isQuoteApproved(row, file.quoteApprovals?.[row.id])), line);
    const receipts = group(records.filter(row => row.type === 'receipt' && orderLine(row)), line);
    const events = [];
    for (const [item, options] of quotes) {
      const dates = options.map(quote => core.date(quote.fields.promisedDelivery));
      const planned = dates[0];
      const order = liveOrders.get(item);
      if (order?.length !== 1 || planned === null || dates.some(date => date !== planned)) continue;
      if (options.some(quote => core.date(quote.fields.date) === null || core.date(quote.fields.date) > planned)) continue;
      const quotation = options[0];
      const quoted = Math.min(...options.map(item => core.date(item.fields.date)));
      const relevant = (receipts.get(item) ?? []).filter(receipt => {
        const at = core.date(receipt.fields.date);
        return at === null || at >= quoted;
      });
      const confirmed = relevant.filter(receipt => !core.missing('receipt', receipt.fields).length && core.integer(receipt.fields.accepted) > 0)
        .sort((a, b) => core.date(a.fields.date) - core.date(b.fields.date));
      const first = confirmed[0], actual = first ? core.date(first.fields.date) : null;
      const bad = relevant.some(receipt => core.missing('receipt', receipt.fields).length);
      if (!first && !globalThis.RelaySourcing.active(order[0])) continue;
      let status = 'Upcoming';
      if (bad) status = 'Receipt needs review';
      else if (first) status = actual > planned ? 'First acceptance late' : 'First acceptance on time';
      else if (today === planned) status = 'Due today';
      else if (today > planned) status = 'Past due · acceptance unrecorded';
      events.push({ order: order[0], quotation, first, planned: iso(planned), actual: actual === null ? '' : iso(actual), status });
    }
    return events.sort((a, b) => b.planned.localeCompare(a.planned) || a.order.id.localeCompare(b.order.id));
  }

  function build(file, options = {}) {
    const assessment = options.assessment ?? core.assess(file.records, file.events, file.decisions, file.reviewHistory);
    const today = core.date(options.date) ?? core.date(globalThis.RelayActions.today());
    const receiving = [...assessment.receivingByOrder.values()].flat();
    const receiptsBySupplier = group(receiving, row => core.supplierKey(row.supplier));
    const recentReviews = [...new Map((file.reviewHistory ?? []).map(item => [item.id, item])).values()];
    const reviews = group(recentReviews.filter(item => item.status === 'Confirmed'), item => core.supplierKey(item.supplier));
    const findings = group(assessment.issues.filter(issue => !issue.decision), issue => core.supplierKey(issue.supplier));
    const liveOrders = group(file.records.filter(row => row.type === 'order' && orderLine(row)), line);
    return new Map([...group(file.records, key)].map(([seller, records]) => {
      const rows = receiptsBySupplier.get(seller) ?? [];
      const valid = records.filter(row => row.type === 'receipt' && !core.missing('receipt', row.fields).length);
      const accepted = valid.reduce((sum, row) => sum + core.integer(row.fields.accepted), 0);
      const rejected = valid.reduce((sum, row) => sum + core.integer(row.fields.rejected || '0'), 0);
      const groups = group(reviews.get(seller) ?? [], item => item.kind);
      const repeated = [...groups.values()].filter(entries => entries.length > 1)
        .map(entries => ({ title: entries.at(-1).title, total: entries.length })).sort((a, b) => b.total - a.total);
      const name = records[0].fields.supplier;
      return [seller, { seller, name, records, accepted: Number.isSafeInteger(accepted) && valid.length ? accepted : null,
        rejected: Number.isSafeInteger(rejected) && valid.length ? rejected : null, receivingGaps: rows.filter(row => row.unmatched > 0),
        findings: findings.get(seller) ?? [], repeated, deliveries: deliveryEvents(file, records, today, liveOrders) }];
    }));
  }

  function render(file, ui, state) {
    const { headline, esc, option, button, badge, recordLink } = ui;
    const profiles = build(file);
    const options = [...profiles.values()].sort((a, b) => a.name.localeCompare(b.name));
    const profile = profiles.get(state.supplierProfile) ?? options[0];
    const head = headline('Supplier evidence', 'Review what the workspace records about deliveries, inspection and billing before choosing a supplier.');
    if (!profile) return `${head}<div class="business-empty"><h2>No suppliers in the register</h2><a class="button button-outline button-small" href="#intake">Import supplier records</a></div>`;
    const { deliveries, records, repeated, findings, receivingGaps } = profile;
    const shown = records.filter(row => ['quote', 'invoice', 'receipt'].includes(row.type)).slice().reverse().slice(0, 15);
    const available = value => value === null ? '—' : value;
    return `${head}<section class="panel business-panel"><div class="business-body">
      <div class="business-form business-field"><label for="supplier-profile">Supplier</label><select id="supplier-profile">${options.map(item => option(item.seller, item.name, item === profile)).join('')}</select></div></div></section>
      <div class="stats business-stats" aria-label="Supplier evidence totals">
      ${[[available(profile.accepted), 'Recorded accepted units'], [available(profile.rejected), 'Recorded rejected units'], [receivingGaps.length, 'Matched lines with a billing gap']].map(([value, label]) =>
        `<div class="stat"><div><strong>${value}</strong><span>${label}</span></div></div>`).join('')}</div>
      <section class="panel business-panel"><div class="panel-heading"><h2>Delivery commitments</h2></div><div class="business-body">
        <p class="muted-copy">Uses dates stated in current approved quotes and the first recorded acceptance of each matching order line.</p>
        ${deliveries.length ? `<div class="table-wrap"><table><thead><tr><th>Order / item</th><th>Quote</th><th>Promised</th><th>First acceptance</th><th>Evidence status</th></tr></thead>
          <tbody>${deliveries.map(item => `<tr><td>${recordLink(item.order.id, item.order.label + ' · ' + item.order.fields.sku)}</td>
            <td>${recordLink(item.quotation.id, item.quotation.label)}</td><td>${esc(item.planned)}</td>
            <td>${item.first ? recordLink(item.first.id, item.actual) : '—'}</td><td>${badge(item.status, item.status.startsWith('Past due') || item.status.endsWith('late') || item.status.endsWith('review') ? 'amber' : 'blue')}</td></tr>`).join('')}</tbody></table></div>`
          : '<p class="muted-copy">No current approved quote supplies a clear promised date for a matching order line.</p>'}</div></section>
      <div class="business-columns"><section class="panel business-panel"><div class="panel-heading"><h2>Recorded findings</h2></div><div class="business-body">
        ${findings.length ? `<ul class="plain-list">${findings.slice(0, 12).map(issue => `<li>${button(esc(issue.title), 'desk-issue', `data-issue-id="${esc(issue.id)}"`)} · ${esc(issue.certainty)}</li>`).join('')}</ul>` : '<p class="muted-copy">No open findings are linked to this supplier.</p>'}
        ${repeated.length ? `<h3 class="record-subheading">Repeated confirmed issues</h3><ul class="plain-list">${repeated.map(entry => `<li>${esc(entry.title)} · ${entry.total} reviewed occurrences</li>`).join('')}</ul>` : ''}</div></section>
        <section class="panel business-panel"><div class="panel-heading"><h2>Supplier records</h2></div><div class="business-body">
        ${shown.length ? `<ul class="plain-list">${shown.map(row => `<li>${esc(core.types[row.type].name)} · ${recordLink(row.id, row.label)}${row.fields.date ? ' · ' + esc(row.fields.date) : ''}</li>`).join('')}</ul>` : '<p class="muted-copy">No quotations, invoices, or receipts are recorded for this supplier.</p>'}</div></section></div>`;
  }

  globalThis.RelaySuppliers = Object.freeze({ build, render });
})();
