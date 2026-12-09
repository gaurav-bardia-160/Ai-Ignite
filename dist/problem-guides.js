(() => {
  'use strict';

  const topics = {
    payments: {
      title: 'Payment reconciliation',
      terms: 'finance bank transfer duplicate settlement refund currency overpayment missing invoice',
      kinds: {
        'payment-currency': 'Payment currency differs',
        'paid-excess': 'Recorded overpayment',
        'pending-excess': 'Scheduled payment risk',
        'unmatched-payment': 'Payment without an invoice',
        'invoice-repeat': 'Possible duplicate invoice'
      },
      steps: [
        'Open the linked invoice and payment records. Match the supplier, reference, currency, and amount against the source documents.',
        'Check the bank ledger. Separate settled transfers from scheduled or reversed entries.',
        'Record what you found and assign the follow-up to the payment reviewer.'
      ],
      escalate: 'Payment reviewer before releasing funds.',
      route: ['impact', 'Open business findings']
    },
    invoices: {
      title: 'Invoice and purchase order checks',
      terms: 'vendor supplier billing bill tax subtotal total overcharge reconciliation',
      kinds: {
        'invoice-value': 'Invoice amount or currency unclear',
        'invoice-math': 'Invoice total differs',
        'excess-billed': 'Invoice quantities exceed the order',
        'cumulative-billed': 'Combined billed quantities exceed the order',
        'quote-po': 'Quote and invoice reference different orders',
        'quote-variance': 'Invoice cost exceeds the quote'
      },
      steps: [
        'Match the invoice number, supplier, purchase order, and item code with the documents on file.',
        'Check the quantities already billed, then reconcile the subtotal, tax, and total in the recorded currency.',
        'Ask the supplier for a corrected document or send the discrepancy and evidence to the invoice reviewer.'
      ],
      escalate: 'Invoice reviewer before posting a disputed invoice.',
      route: ['desk', 'Open Order desk']
    },
    receiving: {
      title: 'Goods receipt and billed quantity checks',
      terms: 'GRN warehouse dock receiving inspection accepted rejected short shipment billed quantity',
      kinds: {
        'receipt-unmatched': 'Receipt needs an order line match',
        'receipt-data': 'Receiving details need verification',
        'receipt-rejected': 'Delivery includes rejected units',
        'receipt-billing-gap': 'Billed units exceed accepted units',
        'receipt-over-order': 'Accepted units exceed ordered quantity'
      },
      steps: [
        'Match the goods receipt, purchase order, and item code to the supplier and receiving date.',
        'Count accepted and rejected units separately for each delivery. Verify partial deliveries and corrections against the inspection notes.',
        'Compare accepted units with the quantities billed. Record any discrepancy and send the supporting references to the receiving and invoice reviewers.'
      ],
      escalate: 'Receiving supervisor and accounts payable when the physical count and supplier bill disagree.',
      route: ['desk', 'Open Order desk']
    },
    orders: {
      title: 'Missing or conflicting order details',
      terms: 'purchase po customer sku item code order line incomplete mismatch',
      kinds: {
        'order-item-conflict': 'Order and document item codes differ',
        'order-item-missing': 'Document cannot be linked to an order line'
      },
      steps: [
        'Check the customer’s source message or document for the current purchase order number and exact item code.',
        'Compare the source with the saved order lines, quantities, and due dates.',
        'Ask the order owner to confirm any ambiguity and record the approved correction.'
      ],
      escalate: 'Order owner when the item, quantity, or deadline is unclear.',
      route: ['desk', 'Open Order desk']
    },
    suppliers: {
      title: 'Supplier stock or delivery issues',
      terms: 'quote quotation capacity inventory lead time stock shortage late delivery supplier freight minimum lot',
      kinds: { availability: 'Quote stock falls short', delivery: 'Quote delivery may be late' },
      steps: [
        'Confirm the order quantity, delivery deadline, and current quote validity.',
        'Compare eligible quotes and verify stock, minimum quantities, freight, and delivery estimates.',
        'Record the supplier’s written confirmation and send the proposed allocation for approval.'
      ],
      escalate: 'Purchasing lead when a quote cannot meet confirmed requirements.',
      route: ['planning', 'Open Scenario planning']
    },
    specifications: {
      title: 'Product identity and compatibility',
      terms: 'sku model engineering part voltage connector dimension approved specification component',
      kinds: { 'spec-quote': 'Quote conflicts with specifications', 'possible-product': 'Product identity needs confirmation' },
      steps: [
        'Confirm the exact item code and open its latest approved specification.',
        'Compare the attributes and units on the supplier document. Ask the supplier to verify missing information.',
        'Send any deviation to the specification owner with the source and the affected order.'
      ],
      escalate: 'Specification owner before accepting a substitute.',
      route: ['compatibility', 'Open Compatibility check']
    },
    productCopy: {
      title: 'Listing and packaging corrections',
      terms: 'label carton artwork proof barcode print product claims ecommerce returns pack warning',
      kinds: {
        'spec-listing': 'Listing conflicts with specifications',
        'spec-packaging': 'Packaging conflicts with specifications',
        'copy-proof-conflict': 'Listing and packaging disagree'
      },
      steps: [
        'Match the listing and artwork to the approved product and item code.',
        'Compare the claims, barcode, quantities, origin, and warnings with the approved copy.',
        'Attach the corrected version to the applicable review and get the release decision recorded.'
      ],
      escalate: 'Product or quality owner before publishing or printing corrected copy.',
      route: ['records', 'Open Business records']
    },
    handover: {
      title: 'Handover and blocked work',
      terms: 'shift pending ownership waiting escalation staff next employee notes takeover',
      kinds: {},
      steps: [
        'Name the person or team taking over and explain what is blocking the work.',
        'Link the affected findings. State the next action, the owner, and the deadline.',
        'Ask the incoming employee to acknowledge the handover and flag any missing context.'
      ],
      escalate: 'Shift lead if an urgent action has no owner or the incoming employee is unavailable.',
      route: ['actions', 'Open Action queue']
    }
  };
  const topicsByKind = new Map(Object.entries(topics).flatMap(([topic, entry]) => Object.keys(entry.kinds).map(kind => [kind, topic])));
  const topicFor = kind => topicsByKind.get(kind) ?? '';
  const normalize = value => String(value ?? '').normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim();
  const dateText = stamp => {
    const date = new Date(stamp);
    return Number.isFinite(+date) ? date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  };

  function build(file, { query = '', topic = '' } = {}) {
    const latest = new Map();
    for (const review of file.reviewHistory ?? []) {
      if (review.id) latest.set(review.id, review);
    }
    const counts = new Map();
    for (const review of latest.values()) {
      if (review.status === 'Confirmed' && topicFor(review.kind)) counts.set(review.kind, (counts.get(review.kind) ?? 0) + 1);
    }
    const terms = normalize(String(query).slice(0, 100)).split(' ').filter(Boolean);
    return Object.entries(topics).filter(([key]) => !topic || topic === key).flatMap(([key, entry]) => {
      const guide = file.problemGuides?.[key];
      const title = guide?.title ?? entry.title;
      const steps = guide?.steps ?? entry.steps;
      const escalate = guide?.escalate ?? entry.escalate;
      const searchable = normalize([title, entry.title, entry.terms, ...Object.values(entry.kinds), ...steps, escalate].join(' '));
      if (!terms.every(term => searchable.includes(term))) return [];
      const findings = Object.entries(entry.kinds).filter(([kind]) => counts.has(kind)).map(([kind, label]) => ({ kind, label, count: counts.get(kind) }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
      const confirmed = findings.reduce((total, item) => total + item.count, 0);
      return [{ key, title, topicTitle: entry.title, steps, escalate, route: entry.route, guide, findings, confirmed }];
    }).sort((a, b) => b.confirmed - a.confirmed);
  }

  function save(file, values, { timestamp = new Date().toISOString() } = {}) {
    const topic = String(values.topic ?? '');
    if (!Object.hasOwn(topics, topic)) throw new Error('Choose a problem guide topic.');
    const guides = file.problemGuides ?? {};
    const existing = guides[topic];
    const revision = String(values.revision ?? '');
    if (revision !== String(existing?.revision ?? 0)) throw new Error('This guide changed. Open the latest version before editing.');
    const title = String(values.title ?? '').trim();
    const author = String(values.author ?? '').trim();
    const escalate = String(values.escalate ?? '').trim();
    const steps = String(values.steps ?? '').split(/\r?\n/).map(line => line.trim().replace(/^(?:\d{1,2}[.)]|[-*•])\s+/, '')).filter(Boolean);
    if (!title || title.length > 100 || !author || author.length > 80 || !steps.length || steps.length > 10 ||
        steps.some(step => step.length > 250) || escalate.length > 250) {
      throw new Error('Enter a title, your name, and up to ten steps of 250 characters each.');
    }
    if (existing && title === existing.title && author === existing.author && escalate === existing.escalate &&
        steps.length === existing.steps.length && steps.every((step, i) => step === existing.steps[i])) return file;
    const update = { title, author, steps, escalate, revision: (existing?.revision ?? 0) + 1, updatedAt: timestamp };
    const history = [...(existing?.history ?? []), { revision: update.revision, author, updatedAt: timestamp, title, steps, escalate }];
    return { ...file, problemGuides: { ...guides, [topic]: { ...update, history } } };
  }

  function editor(entry, { esc }) {
    const { key, title, guide, steps, escalate } = entry;
    return `<details class="record-revisions"><summary>${guide ? 'Edit team guide' : 'Write team guide'}</summary>
      <form class="business-form edit-form action-form" data-business-form="guide-save">
        <input type="hidden" name="topic" value="${esc(key)}"><input type="hidden" name="revision" value="${guide?.revision ?? 0}">
        <div class="record-fields"><label>Guide title<input name="title" maxlength="100" required value="${esc(title)}"></label>
        <label>Your name<input name="author" maxlength="80" required></label></div>
        <label>Procedure steps (one step per line)<textarea name="steps" maxlength="2510" rows="5" required>${esc(steps.join('\n'))}</textarea></label>
        <label>When to escalate<input name="escalate" maxlength="250" value="${esc(escalate)}"></label>
        <button type="submit" class="button button-dark button-small">Save team guide</button>
      </form></details>`;
  }

  function card(entry, open, ui) {
    const { esc, badge } = ui;
    const { guide, title, topicTitle, steps, escalate, route, findings, confirmed } = entry;
    const version = guide ? `Revision ${guide.revision} · ${guide.author} · ${dateText(guide.updatedAt)}` : 'Relay starter guide';
    const label = confirmed === 1 ? '1 confirmed finding' : `${confirmed} confirmed findings`;
    const history = guide?.history?.slice(0, -1).reverse() ?? [];
    return `<details class="issue" data-guide-topic="${esc(entry.key)}" ${open ? 'open' : ''}><summary>
      <span><strong>${esc(title)}</strong><small>${esc([topicTitle !== title && topicTitle, version, confirmed && label].filter(Boolean).join(' · '))}</small></span>
      ${badge(guide ? 'Team guide' : 'Starter guide', guide ? 'green' : 'muted')}<span class="issue-caret" aria-hidden="true">›</span></summary>
      <div class="issue-detail"><ol class="plain-list">${steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol>
      ${escalate ? `<h3>When to escalate</h3><p>${esc(escalate)}</p>` : ''}
      <a class="button button-outline button-small" href="#${route[0]}">${route[1]}</a>
      ${findings.length ? `<h3>Confirmed findings in business memory</h3><ul class="plain-list">${findings.map(item => `<li>${esc(item.label)} · ${item.count}</li>`).join('')}</ul>` : ''}
      ${editor(entry, ui)}
      ${history.length ? `<details class="record-revisions"><summary>Guide history</summary><ul class="plain-list">${history.map(entry => `<li><strong>Revision ${entry.revision}</strong> · ${esc(entry.author)} · ${esc(dateText(entry.updatedAt))}
        <p>${esc(entry.title)}</p><ol>${entry.steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol>
        ${entry.escalate ? `<p>${esc(entry.escalate)}</p>` : ''}</li>`).join('')}</ul></details>` : ''}</div></details>`;
  }

  function render(file, ui, state = {}) {
    const { esc, option, headline } = ui;
    const query = state.guideQuery ?? '';
    const topic = Object.hasOwn(topics, state.guideTopic) ? state.guideTopic : '';
    const visible = build(file, { query, topic });
    return `${headline('Problem guides', 'Find the next step when work gets stuck and save procedures your team can reuse.')}
      <section class="panel business-panel"><div class="panel-heading"><h2>Find a procedure</h2></div>
      <div class="business-body"><form class="business-form record-search" data-business-form="guide-search">
      <div class="business-field"><label for="guide-search-topic">Topic</label><select id="guide-search-topic" name="topic">${option('', 'All topics', !topic)}${Object.entries(topics).map(([key, entry]) => option(key, entry.title, key === topic)).join('')}</select></div>
      <div class="business-field"><label for="guide-search-keywords">Search guides</label><input id="guide-search-keywords" name="query" maxlength="100" value="${esc(query)}" placeholder="Try missing invoice or late delivery"></div>
      <button type="submit" class="button button-dark button-small">Search</button></form>
      <p class="muted-copy">Team guides are written and saved in this local workspace. Starter guides provide steps you can adapt.</p></div></section>
      ${visible.length ? `<div class="panel issue-list">${visible.map(entry => card(entry, visible.length === 1, ui)).join('')}</div>`
        : '<div class="business-empty"><h3>No guides match</h3><p>Try another search term or choose All topics.</p></div>'}`;
  }

  globalThis.RelayProblemGuides = Object.freeze({ build, render, save, topicFor });
})();
