(() => {
  'use strict';
  const firewall = globalThis.RelayFirewall;
  const core = globalThis.RelayImpact;
  const tone = state => state === 'Verified' || state === 'Approved' ? 'green' : state === 'Incomplete' || state === 'Human review' ? 'blue' : 'amber';

  function quotePanel(file, record, { esc, badge }) {
    const approval = file.quoteApprovals?.[record.id];
    if (firewall.isQuoteApproved(record, approval)) return `<p class="review-record">${badge('Terms approved', 'green')} ${esc(approval.author)} · ${esc(approval.note)}</p>`;
    return `<section class="receipt-checks"><h3 class="record-subheading">Quotation verification</h3>
      ${approval ? '<p class="muted-copy">The terms changed after the previous approval.</p>' : ''}
      <form class="business-form decision-form" data-business-form="approve-quote" data-id="${esc(record.id)}" data-revision="${record.revision}">
        <label>Quote reviewer<input name="author" required maxlength="80"></label>
        <label>Approval note<input name="note" required maxlength="500"></label>
        <button class="button button-outline button-small">Approve current terms</button>
      </form></section>`;
  }

  function policyPanel(file, { esc, option }, state) {
    const draft = file.invoicePolicyDraft;
    const active = file.invoicePolicy;
    const describe = rule => `Invoices above ${core.money(rule.cents, rule.currency)} dated from ${rule.effective} require sign-off from ${rule.manager}.`;
    const events = (file.invoicePolicyHistory ?? []).slice().reverse();
    const suggestion = policySuggestion(file);
    return `<section class="panel business-panel"><div class="panel-heading"><h2>Invoice policy</h2></div><div class="business-body">
      <p class="muted-copy">${active ? esc(describe(active)) : 'Add a company threshold for a separate manager sign-off.'}</p>
      ${suggestion ? `<p>${esc(suggestion)}</p>` : ''}
      <details class="record-revisions" ${draft || state.verificationPolicyOpen ? 'open' : ''}><summary>Review or change policy</summary>
      ${draft ? `<p><strong>Draft</strong> · ${esc(describe(draft))}</p>
        <p>Matches ${file.records.filter(row => row.type === 'invoice' && firewall.triggers(row.fields, draft)).length} saved invoice(s) under the proposed terms.</p>
        <form class="business-form edit-form action-form" data-business-form="publish-invoice-policy" data-id="${esc(draft.id)}"><label>Policy reviewer<input name="author" required maxlength="80"></label>
        <button class="button button-outline button-small">Activate policy</button></form>` : ''}
      <form class="business-form edit-form action-form" data-business-form="draft-invoice-policy"><input type="hidden" name="previous" value="${esc(draft?.id)}"><div class="record-fields">
        <label>Approval threshold<input name="amount" inputmode="decimal" maxlength="30" required></label>
        <div class="business-field"><label for="policy-currency">Policy currency</label><select id="policy-currency" name="currency">${['INR', 'USD', 'EUR', 'GBP'].map(value => option(value, value, value === (active?.currency ?? 'INR'))).join('')}</select></div>
        <label>Effective date<input name="effective" type="date" required></label>
        <label>Manager name<input name="manager" maxlength="80" required></label>
        <label>Policy author<input name="author" maxlength="80" required></label></div>
        <button class="button button-outline button-small">Save policy draft</button></form>
      ${events.length ? `<h3 class="record-subheading">Activated versions</h3><ul class="plain-list">${events.slice(0, 10).map(rule => `<li>${esc(describe(rule))} Approved by ${esc(rule.approvedBy)}.</li>`).join('')}</ul>` : ''}</details></div></section>`;
  }

  function policySuggestion(file) {
    const latest = new Map(file.reviewHistory.map(item => [item.id, item]));
    const counts = [...latest.values()].filter(item => item.status === 'Confirmed' && ['pending-excess', 'paid-excess', 'receipt-billing-gap'].includes(item.kind));
    return counts.length >= 2 ? `${counts.length} distinct confirmed payment or receiving discrepancies support an additional manager review before high-value invoice approval.` : '';
  }

  function render(file, ui, state) {
    const { esc, headline, option, badge, recordLink } = ui;
    const invoices = file.records.filter(record => record.type === 'invoice');
    const assessment = core.assess(file.records, file.events, file.decisions, file.reviewHistory);
    const receiptGaps = new Set(assessment.issues.filter(item => ['receipt-billing-gap', 'pending-excess', 'paid-excess'].includes(item.kind)).flatMap(item => item.ids));
    const counts = new Map();
    for (const order of file.records.filter(record => record.type === 'order')) {
      const key = [core.ref(order.fields.orderId), core.ref(order.fields.sku)].join('|');
      const lines = counts.get(key) ?? [];
      lines.push(order);
      counts.set(key, lines);
    }
    const missingReceipt = invoices.filter(record => {
      return core.invoiceDetails(record).rows.some(item => {
        const po = core.ref(item.fields.orderId), sku = core.ref(item.fields.sku);
        const linked = counts.get(`${po}|${sku}`);
        return po && sku && linked?.length === 1 && !assessment.receivingByOrder.get(linked[0].id)?.some(row => row.invoiceIds.includes(record.id));
      });
    });
    const corrected = new Set((file.invoiceReviews ?? []).filter(review => review.correctedHoldAt).map(review => review.id));
    const id = invoices.find(record => record.id === state.verificationId)?.id ?? invoices.find(record => receiptGaps.has(record.id))?.id ??
      missingReceipt[0]?.id ?? invoices[0]?.id;
    const title = headline('Invoice verification', 'Check recorded evidence before approving an invoice in Relay.');
    if (!id) return `${title}<section class="panel business-panel"><div class="panel-heading"><h2>No invoices to check</h2><a class="button button-dark button-small" href="#intake">Import records</a></div></section>${policyPanel(file, ui, state)}`;
    const report = firewall.evaluate(file, id, assessment);
    const find = value => file.records.find(record => record.id === value);
    const links = ids => ids.map(find).filter(Boolean).map(record => recordLink(record.id, record.label || record.id)).join('');
    const pastApproval = report.reviews.findLast(item => item.status === 'Approved');
    const latestHold = report.reviews.findLast(item => item.status === 'Held' && item.signature === report.signature);
    const pastHold = report.reviews.findLast(item => item.status === 'Held');
    let status = '';
    if (report.approval) status = `<p class="review-record">Approved by <strong>${esc(report.approval.author)}</strong> · ${esc(report.approval.note)}
      ${report.approval.correctedHoldAt ? '<br>Previous hold cleared after evidence was reviewed.' : ''}</p>`;
    else if (pastApproval) status = '<p class="business-notice warn">Evidence changed since approval. Review the current checks before approving again.</p>';
    else if (latestHold) status = `<p class="business-notice warn">Held by ${esc(latestHold.author)} · ${esc(latestHold.note)}</p>`;
    else if (pastHold && report.state === 'Verified') status = '<p class="review-record">The evidence now satisfies the checks. Review the correction before approving.</p>';
    const missing = report.checks.filter(item => item.state === 'Incomplete');
    return `${title}
      <div class="stats business-stats" aria-label="Verification counts">
        <div class="stat"><div><strong>${invoices.filter(record => receiptGaps.has(record.id)).length}</strong><span>Invoices with receipt or payment discrepancies</span></div></div>
        <div class="stat"><div><strong>${missingReceipt.length}</strong><span>Invoices awaiting receipt evidence</span></div></div>
        <div class="stat"><div><strong>${corrected.size}</strong><span>Invoices approved after a hold</span></div></div>
      </div>
      <section class="panel business-panel"><div class="panel-heading"><h2>Approval checkpoint</h2>${badge(report.approval ? 'Approved' : report.state, tone(report.state))}</div>
      <div class="business-body"><div class="business-form business-field"><label for="verification-invoice">Invoice to verify</label>
      <select id="verification-invoice">${invoices.map(record => option(record.id, `${record.label} · ${record.fields.supplier}`, record.id === id)).join('')}</select></div>
      <p class="muted-copy">These checks use the latest local business records. Approval here records a review decision.</p>${status}
      ${state.mode === 'example' && report.invoice.label === 'IND-831' && !file.records.some(record => record.label === 'GR-222') ? `<div class="receipt-checks"><p>Indigo’s invoice bills ten closures. The first receipt records eight accepted. Record a hold, then add the follow-up receipt to see the checkpoint recheck the invoice.</p>${ui.button('Add sample follow-up receipt', 'sample-receipt')}</div>` : ''}
      ${report.expanded && report.rows.length ? `<div class="table-wrap"><table><thead><tr><th>Line</th><th>Purchase order</th><th>SKU</th><th>Billed units</th><th>Line subtotal</th><th>Freight</th></tr></thead>
        <tbody>${report.rows.map(row => `<tr><td>${esc(row.lineNumber)}</td><td>${esc(row.fields.orderId)}</td><td>${esc(row.fields.sku)}</td>
          <td>${esc(row.fields.quantity)}</td><td>${esc(row.fields.subtotal)}</td><td>${esc(row.fields.fees || '0')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="issue-list">${report.checks.map(check => `<details class="issue" ${check.state !== 'Verified' ? 'open' : ''}><summary>
        <span><strong>${esc(check.name)}</strong></span>${badge(check.state, tone(check.state))}<span class="issue-caret" aria-hidden="true">›</span></summary>
        <div class="issue-detail"><ul class="plain-list">${check.evidence.map(text => `<li>${esc(text)}</li>`).join('')}</ul>${check.action ? `<p>${esc(check.action)}</p>` : ''}
        ${check.ids.length ? `<div class="linked-records">${links(check.ids)}</div>` : ''}</div></details>`).join('')}</div>
      ${missing.length ? `<details class="record-revisions"><summary>What to clarify (${missing.length})</summary><ul class="plain-list">${missing.map(check => `<li>${esc(check.action)}</li>`).join('')}</ul></details>` : ''}
      ${report.needsManager ? `<form class="business-form decision-form" data-business-form="manager-review" data-id="${esc(id)}" data-base="${esc(report.base)}">
        <label>Manager sign-off<input name="author" maxlength="80" required></label><label>Sign-off note<input name="note" maxlength="500" required></label>
        <button class="button button-outline button-small">Record manager sign-off</button></form>` : ''}
      ${(!report.approval && (!latestHold || report.state === 'Verified')) ? `<form class="business-form decision-form" data-business-form="verify-invoice" data-id="${esc(id)}" data-signature="${esc(report.signature)}">
        <label>Invoice reviewer<input name="author" maxlength="80" required></label><label>Invoice decision note<input name="note" maxlength="500" required></label>
        <input type="hidden" name="status" value="${report.state === 'Verified' ? 'Approved' : 'Held'}">
        <button class="button button-dark button-small">${report.state === 'Verified' ? 'Approve verified invoice' : 'Record hold'}</button></form>` : ''}
      ${report.reviews.length ? `<details class="record-revisions"><summary>Invoice decision history</summary><ul class="plain-list">
        ${report.reviews.slice(-10).reverse().map(item => `<li>${esc(item.status)} · ${esc(item.author)} · ${esc(new Date(item.at).toLocaleString())}<p>${esc(item.note)}</p></li>`).join('')}</ul></details>` : ''}</div></section>
      ${missingReceipt.length ? `<section class="panel business-panel"><div class="panel-heading"><h2>Invoices awaiting receipt evidence</h2></div><div class="business-body">
        <ul class="plain-list">${missingReceipt.slice(0, 20).map(record => `<li>${ui.button(esc(record.label), 'open-verification', `data-record-id="${esc(record.id)}"`)}
          <span>${esc(record.fields.supplier)} · ${esc(record.fields.orderId)} · ${esc(record.fields.sku)}</span></li>`).join('')}</ul>${missingReceipt.length > 20 ? '<p class="muted-copy">Showing the first 20 invoices. Use the invoice selector to review the others.</p>' : ''}</div></section>` : ''}
      ${trace(file, report, state, ui)}${policyPanel(file, ui, state)}`;
  }

  function trace(file, report, state, { esc, recordLink, option }) {
    const ids = new Set(report.ids);
    const records = new Map(file.records.map(record => [record.id, record]));
    const events = file.events.filter(event => ids.has(event.id)).slice(-12).reverse();
    const current = report.ids.map(id => records.get(id)).filter(Boolean);
    const scenario = state.orderScenario;
    const result = scenario?.signature === report.signature && scenario.id === report.invoice.id ? scenario.result : null;
    const order = result?.order ?? report.orders[0];
    return `<section class="panel business-panel"><div class="panel-heading"><h2>Connected evidence and changes</h2></div><div class="business-body">
      <div class="linked-records">${current.map(record => recordLink(record.id, `${core.types[record.type].name} · ${record.label}`)).join('')}</div>
      ${events.length ? `<details class="record-revisions"><summary>Evidence timeline</summary>
        <ul class="plain-list">${events.map(event => {
          const record = records.get(event.id);
          return `<li>${esc(new Date(event.at).toLocaleString())} · ${esc(event.type)} · ${recordLink(record.id, record.label)}
            ${event.type === 'Revised' && event.changed?.length ? `<p>${esc(event.changed.map(key => core.fieldLabels[key] ?? key).join(', '))}</p>` : ''}</li>`;
        }).join('')}</ul></details>` : ''}
      ${order ? `<form class="business-form edit-form action-form" data-business-form="simulate-order" data-id="${esc(report.invoice.id)}">
        ${report.orders.length > 1 ? `<div class="business-field"><label for="simulate-order-line">Order line to simulate</label><select id="simulate-order-line" name="order">
          ${report.orders.map(item => option(item.id, `${item.label} · ${item.fields.sku}`, order.id === item.id)).join('')}</select></div>`
          : `<input type="hidden" name="order" value="${esc(order.id)}">`}
        <label>What if the customer changes the quantity?<input class="scenario-quantity" name="quantity" type="number" min="1" step="1" value="${esc(result?.quantity ?? order.fields.quantity)}" required></label>
        <button class="button button-outline button-small">Test quantity change</button></form>` : ''}
      ${result ? `<div class="scenario-output"><strong>Hypothetical · ${result.from} → ${result.quantity} units · ${esc(result.current)} → ${esc(result.state)}</strong>
        ${result.valueChange ? `<p>Order value change at the recorded selling price · ${esc(core.money(result.valueChange.cents, result.valueChange.currency))}</p>` : ''}
        ${result.newIssues.length || result.cleared.length ? `<ul class="plain-list">${result.newIssues.map(issue => `<li><strong>${esc(issue.title)}</strong> · ${esc(issue.evidence.join(' '))}</li>`).join('')}
          ${result.cleared.map(issue => `<li>Would clear · ${esc(issue.title)}</li>`).join('')}</ul>` : '<p>No order-level findings would change under these assumptions.</p>'}</div>` : ''}</div></section>`;
  }

  globalThis.RelayVerification = Object.freeze({ render, quotePanel });
})();
