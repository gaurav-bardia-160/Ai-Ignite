(() => {
  'use strict';
  const core = globalThis.RelayImpact;
  const intake = globalThis.RelayIntake;
  const memory = globalThis.RelayMemory;
  const actions = globalThis.RelayActions;
  const sourcing = globalThis.RelaySourcing;
  const handover = globalThis.RelayHandover;
  const shiftBoard = globalThis.RelayShiftBoard;
  const guides = globalThis.RelayProblemGuides;
  const firewall = globalThis.RelayFirewall;
  const verification = globalThis.RelayVerification;
  const commitments = globalThis.RelayCommitments;
  const views = { 'my-work': 'My work', desk: 'Order desk', impact: 'Business impact', actions: 'Action queue', handover: 'Shift handover', guides: 'Problem guides',
    intake: 'Universal import', records: 'Business records', planning: 'Scenario planning', verification: 'Invoice verification',
    commitments: 'Commitments', suppliers: 'Supplier evidence' };
  const state = { mode: 'work', data: null, sample: null, staged: [], error: '', busy: false, notice: '', selected: '', typeFilter: '', query: '', issueFilter: 'Open', actionFilter: 'Active' };
  const personPreference = 'relay-work-person-v1';
  function savedPerson() {
    try { return (localStorage.getItem(personPreference) ?? '').slice(0, 80); } catch { return ''; }
  }
  state.workPerson = savedPerson();
  state.attentionFilter = 'All';
  state.attentionLimit = 6;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('relay-business') : null;
  let host;
  let loading;
  let attentionCache;
  let searchCache;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const button = (label, action, data = '', primary = false) => `<button type="button" class="button ${primary ? 'button-dark' : 'button-outline'} button-small" data-business="${action}" ${data}>${label}</button>`;
  const option = (value, label, selected) => `<option value="${esc(value)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`;
  const typeOptions = selected => Object.entries(core.types).map(([id, type]) => option(id, type.name, selected === id)).join('');
  const badge = (text, color = 'muted') => `<span class="badge ${color}">${esc(text)}</span>`;
  const info = (text, kind = '') => `<p class="business-notice ${kind}" role="status">${esc(text)}</p>`;
  const data = () => (state.mode === 'example' ? state.sample : state.data) ?? memory.blank();
  const impact = file => core.assess(file.records, file.events, file.decisions, file.reviewHistory);
  const byId = (file, id) => file.records.find(record => record.id === id);
  const recordIdentities = file => new Map(file.records.map(record => [record.identity ?? record.id, record]));
  const summary = record => record?.label || 'Unlabelled record';
  const statusColor = status => ({ Documented: 'amber', Projected: 'blue', Possible: 'muted', Confirmed: 'green', Dismissed: 'muted', 'Action approved': 'green' })[status] ?? 'muted';
  const recordLink = (id, text) => `<a href="#records" class="business-link" data-business="record" data-record-id="${esc(id)}">${esc(text)}</a>`;
  const headline = (title, desc) => `<div class="business-head"><div><h1>${title}</h1><p>${desc}</p></div><div class="page-actions">${state.mode === 'example' ? `${badge('Example workspace', 'blue')} ${button('Return to working records', 'mode')}` : button('Try a linked example', 'mode')}</div></div>`;
  const ui = { esc, option, badge, button, headline, recordLink };
  const guideButton = issue => guides.topicFor(issue.kind) ? button('Open problem guide', 'open-guide', `data-kind="${esc(issue.kind)}"`) : '';

  function refresh() { if (host && (views[host.route()] || host.route() === 'overview')) host.refresh(); }
  function announce(text) { host.announce(text); }
  function loaded() {
    if (state.data || loading) return;
    loading = memory.load('work').then(file => { state.data = file; }, error => { state.error = `Local records are unavailable. ${error.message}`; state.data = memory.blank(); })
      .finally(() => { loading = null; refresh(); host?.searchUpdated?.(); });
  }
  if (channel) channel.onmessage = async () => {
    try {
      state.data = await memory.load('work');
      if (host?.route() !== 'intake' && !state.busy && !state.editing && !document.querySelector('.business-form[data-dirty]')) refresh();
      host?.searchUpdated?.();
    } catch { /* The current view remains usable. */ }
  };

  async function commit(transform, success) {
    if (state.busy) return;
    const mode = state.mode;
    const origin = document.querySelector('.business-view');
    state.error = ''; state.notice = ''; state.busy = true;
    origin?.setAttribute('aria-busy', 'true');
    origin?.querySelector('.save-error')?.remove();
    let keepDraft = false;
    try {
      let before;
      const apply = file => { before = file; return transform(file); };
      if (mode === 'example') state.sample = apply(state.sample);
      else { state.data = await memory.write('work', apply); channel?.postMessage('updated'); }
      success?.(before, mode === 'example' ? state.sample : state.data);
      if (state.notice) announce(state.notice);
    } catch (error) {
      state.error = error.message;
      if (error.name === 'StaleImportError' && mode === 'work') {
        try { state.data = await memory.load('work'); } catch { /* The original save error is still displayed. */ }
      }
      keepDraft = Boolean(origin?.isConnected && origin.querySelector('.business-form[data-dirty]'));
      if (keepDraft) {
        const reload = error.name === 'StaleRecordError' ? button('Reload saved record', 'reload-record') : '';
        origin.insertAdjacentHTML('afterbegin', `<div class="business-notice warn save-error"><p role="alert">${esc(error.message)}</p>${reload}</div>`);
        origin.querySelector('.save-error').scrollIntoView({ block: 'nearest' });
      } else announce(error.message);
    } finally {
      state.busy = false;
      origin?.setAttribute('aria-busy', 'false');
      if (!keepDraft) refresh();
    }
  }

  function editFields(kind, fields, index = '', locked = false) {
    return core.types[kind].fields.map(key => {
      const name = index === '' ? key : `${index}:${key}`;
      const id = `biz-${name}`;
      const compulsory = core.types[kind].required.includes(key);
      if (key === 'invoiceItems') return `<label class="record-field invoice-lines-editor" for="${id}"><span>Invoice lines</span>
        <textarea id="${id}" name="${esc(name)}" maxlength="24000" rows="4" aria-describedby="${id}-hint" ${locked ? 'disabled' : ''}>${esc(fields[key])}</textarea>
        <small id="${id}-hint">One line per row using pipes. Enter line number | purchase order | SKU | quantity | line subtotal before tax | quote number | freight included in line subtotal. Quote number and freight can be blank.</small></label>`;
      return `<label class="record-field" for="${id}"><span>${core.fieldLabels[key]}${compulsory ? ' *' : ''}</span><input id="${id}" name="${esc(name)}" value="${esc(fields[key])}" maxlength="500" ${locked ? 'disabled' : ''}></label>`;
    }).join('');
  }

  function changeNotice(file) {
    const effect = state.effect;
    if (!effect) return '';
    return `<section class="panel business-panel"><div class="panel-heading"><h2>Latest change impact</h2>${button('Dismiss', 'dismiss-effect')}</div><div class="business-body change-impact"><p><strong>${effect.affected.length}</strong> linked records · <strong>${effect.raised.length}</strong> new or changed findings · <strong>${effect.cleared.length}</strong> cleared</p>
      ${effect.affected.length ? `<ul class="plain-list">${effect.affected.slice(0, 8).map(record => `<li>${recordLink(record.id, `${core.types[record.type].name} · ${summary(record)}`)}</li>`).join('')}</ul>` : ''}
      ${effect.raised.length ? `<ul class="plain-list">${effect.raised.slice(0, 6).map(issue => `<li>${esc(issue.title)}${issue.exposure ? ` · ${esc(core.money(issue.exposure.cents, issue.exposure.currency))} ${esc(issue.exposure.label.toLowerCase())}` : ''}</li>`).join('')}</ul>` : ''}
      ${effect.cleared.length ? `<p>Cleared after the change: ${effect.cleared.map(issue => esc(issue.title)).join(' · ')}</p>` : ''}</div></section>`;
  }

  function impactPage(file) {
    const result = impact(file);
    const open = result.issues.filter(item => !item.decision);
    const list = result.issues.filter(item => state.issueFilter === 'All' || (state.issueFilter === 'Open' ? !item.decision : item.decision));
    const recorded = new Map();
    for (const issue of open.filter(item => item.kind === 'paid-excess')) recorded.set(issue.exposure.currency, (recorded.get(issue.exposure.currency) ?? 0) + issue.exposure.cents);
    const sum = [...recorded].filter(([, value]) => Number.isSafeInteger(value)).map(([currency, value]) => core.money(value, currency)).join(' · ');
    return `${headline('Business impact', 'Review problems across orders, suppliers, payments, and product records.')}
      <div class="stats business-stats" aria-label="Workspace totals">${[[open.length, 'Open findings'], [result.links.length, 'Record links'], [sum || '—', 'Recorded excess payments under review']].map(([value, label]) => `<div class="stat"><div><strong>${esc(value)}</strong><span>${label}</span></div></div>`).join('')}</div>
      ${changeNotice(file)}
      <section class="panel business-panel"><div class="panel-heading"><h2>Resolution workspace</h2><div><a class="button button-outline button-small" href="#actions">Action queue</a>${result.issues.length ? button('Export findings', 'report') : ''}<a class="button button-dark button-small" href="#intake">Import records</a></div></div>
      <div class="business-body"><div class="issue-toolbar"><div class="filters" role="group" aria-label="Filter findings">${['Open', 'Reviewed', 'All'].map(value => `<button type="button" class="filter ${state.issueFilter === value ? 'active' : ''}" aria-pressed="${state.issueFilter === value}" data-business="issue-filter" data-value="${value}">${value}</button>`).join('')}</div><p>Estimates are listed per finding. Related amounts can overlap.</p></div>
      ${list.length ? `<div class="issue-list">${list.map(item => issueCard(item, file)).join('')}</div>` : `<div class="business-empty"><h3>${file.records.length ? 'No findings match this view' : 'Start with a document or spreadsheet'}</h3><p>${file.records.length ? 'Import more records or check a different review status.' : 'Import orders, invoices, quotes, or product records. Relay will propose links and show their consequences for review.'}</p></div>`}</div></section>`;
  }

  function issueCard(issue, file) {
    return `<details class="issue" ${state.openIssue === issue.id ? 'open' : ''} data-issue="${esc(issue.id)}"><summary><span><strong>${esc(issue.title)}</strong>${issue.exposure ? `<small>${esc(issue.exposure.label)} · ${esc(core.money(issue.exposure.cents, issue.exposure.currency))}</small>` : ''}</span>${badge(issue.decision?.status || issue.certainty, statusColor(issue.decision?.status || issue.certainty))}<span class="issue-caret" aria-hidden="true">›</span></summary><div class="issue-detail">
      <h3>Evidence</h3><ul class="plain-list">${issue.evidence.map(item => `<li>${esc(item)}</li>`).join('')}</ul><div class="linked-records">${issue.ids.map(id => recordLink(id, summary(byId(file, id)))).join('')}</div>
      <h3>Recommended action</h3><p>${esc(issue.action)}</p>
      <div class="shift-scope">${button('Track this action', 'open-action', `data-issue-id="${esc(issue.id)}"`)}${guideButton(issue)}</div>
      ${issue.decision ? `<p class="review-record"><strong>${esc(issue.decision.status)} by ${esc(issue.decision.author)}</strong><br>${esc(issue.decision.note)}</p>` : ''}
      <form class="business-form decision-form" data-business-form="decision" data-id="${esc(issue.id)}" data-evidence="${esc(issue.signature)}" data-reviewed-at="${esc(issue.decision?.at)}"><label>Decision<select name="status">${issue.decision ? option('Reopened', 'Reopen review', true) : ['Confirmed', 'Action approved', 'Dismissed'].map(value => option(value, value, false)).join('')}</select></label><label>Reviewer<input name="author" maxlength="80" required></label><label>Decision note<input name="note" maxlength="500" required></label><button class="button button-dark button-small">Save decision</button></form></div></details>`;
  }

  function actionRows(file) {
    return actions.build(file, { includeId: state.openAction }).filter(row => !state.actionOrder || row.orderIds.includes(state.actionOrder));
  }

  function visibleActions(rows) {
    return rows.filter(row => (!state.actionOwner || row.task?.assignee === state.actionOwner) &&
      (state.actionFilter === 'All' || (state.actionFilter === 'Overdue' ? row.overdue : state.actionFilter === 'Done' ? row.done : !row.done)));
  }

  function actionStatus(row) {
    return row.changed ? 'Evidence changed' : row.task?.status ?? 'Unassigned';
  }

  function actionPage(file) {
    const rows = actionRows(file);
    const visible = visibleActions(rows);
    const owners = [...new Set(rows.map(row => row.task?.assignee).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const order = byId(file, state.actionOrder);
    const totals = [[rows.filter(row => !row.done).length, 'Active'], [rows.filter(row => row.overdue).length, 'Overdue'], [rows.filter(row => !row.task?.assignee && !row.done).length, 'Unassigned']];
    return `${headline('Action queue', 'Assign follow-up work and track progress against the latest business findings.')}
      <div class="stats business-stats action-stats" aria-label="Action totals">${totals.map(([value, name]) => `<div class="stat"><div><strong>${value}</strong><span>${name}</span></div></div>`).join('')}</div>
      <section class="panel business-panel"><div class="panel-heading"><h2>${order ? esc([order.label, order.fields.sku].filter(Boolean).join(' · ')) : 'Follow-up actions'}</h2><div>${order ? button('Show all orders', 'all-actions') : ''}${visible.length ? button('Export actions', 'export-actions') : ''}</div></div>
      <div class="business-body"><div class="issue-toolbar"><div class="filters" role="group" aria-label="Filter actions">${['Active', 'Overdue', 'Done', 'All'].map(value => `<button type="button" class="filter ${state.actionFilter === value ? 'active' : ''}" aria-pressed="${state.actionFilter === value}" data-business="action-filter" data-value="${value}">${value}</button>`).join('')}</div>
      ${owners.length ? `<div class="business-form action-owner"><label>Assignee filter<select id="action-owner">${option('', 'Everyone', !state.actionOwner)}${owners.map(owner => option(owner, owner, state.actionOwner === owner)).join('')}</select></label></div>` : ''}</div>
      ${visible.length ? `<div class="issue-list">${visible.map(row => actionCard(file, row)).join('')}</div>` : `<div class="business-empty"><h3>No actions in this view</h3><p>${rows.length ? 'Change the filters to see other actions.' : 'Open business findings appear here automatically.'}</p></div>`}</div></section>`;
  }

  function actionCard(file, row) {
    const { issue, task } = row;
    const status = actionStatus(row);
    const nextStatus = row.changed && task?.status === 'Done' ? 'To do' : task?.status || 'To do';
    const due = task ? task.due : row.suggestedDue;
    const color = row.changed || row.overdue ? 'amber' : row.done ? 'green' : row.priority === 'Urgent' ? 'amber' : 'blue';
    const sourceStatus = row.cleared ? 'Cleared after a record change' : issue.decision?.status || issue.certainty;
    const links = [...new Set([...row.orderIds, ...issue.ids])].filter(id => byId(file, id)).map(id => recordLink(id, summary(byId(file, id))));
    const audit = (task?.history ?? []).slice().reverse().map(entry => {
      const when = new Date(entry.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      return `<li><strong>${esc(entry.status)}</strong> · ${esc(entry.assignee || 'Unassigned')} · ${esc(when)}${entry.due ? ` · Due ${esc(entry.due)}` : ''}${entry.note ? `<p>${esc(entry.note)}</p>` : ''}</li>`;
    });
    const dueLabel = row.overdue ? 'Overdue since' : task ? 'Due' : 'Suggested due';
    return `<details class="issue" data-action-row="${esc(row.id)}" ${state.openAction === row.id ? 'open' : ''}><summary><span><strong>${esc(issue.title)}</strong><small>${esc([row.priority, task?.assignee, due && `${dueLabel} ${due}`, row.cleared && 'Source cleared'].filter(Boolean).join(' · '))}</small></span>${badge(status, color)}<span class="issue-caret" aria-hidden="true">›</span></summary>
      <div class="issue-detail"><p><strong>${esc(sourceStatus)}</strong> · ${esc(row.reason)}</p>${row.changed ? info('The evidence changed after this action was saved. Review it and record an update.', 'warn') : ''}
      ${issue.exposure ? `<p>${esc(issue.exposure.label)} · <strong>${esc(core.money(issue.exposure.cents, issue.exposure.currency))}</strong></p>` : ''}
      <ul class="plain-list">${issue.evidence.map(value => `<li>${esc(value)}</li>`).join('')}</ul><div class="linked-records">${links.join('')}</div>
      <h3>Recommended action</h3><p>${esc(issue.action)}</p>
      <div class="shift-scope">${row.cleared ? '' : button('Open finding', 'desk-issue', `data-issue-id="${esc(issue.id)}" data-reviewed="${Boolean(issue.decision)}"`)}
      ${!row.cleared && !row.done ? button('Add to handover', 'open-handover', `data-issue-id="${esc(issue.id)}"`) : ''}${guideButton(issue)}</div>
      <form class="business-form edit-form action-form" data-business-form="action" data-id="${esc(row.id)}" data-revision="${task?.revision ?? 0}" data-evidence="${esc(row.evidence)}" data-changed="${row.changed}">
        <div class="record-fields"><label>Assignee<input name="assignee" maxlength="80" value="${esc(task?.assignee)}"></label>
        <label>Follow-up due date<input name="due" type="date" value="${esc(due)}"></label>
        <label>Action status<select name="status" data-action-status>${actions.statuses.map(value => option(value, value, value === nextStatus)).join('')}</select></label>
        <label>Update note<input name="note" maxlength="500" ${row.changed || nextStatus === 'Done' ? 'required' : ''}></label></div>
        <button class="button button-dark button-small">Save action</button></form>
      ${audit.length ? `<details class="record-revisions"><summary>Action history</summary><ul class="plain-list">${audit.join('')}</ul></details>` : ''}</div></details>`;
  }

  function previewChanges(staged) {
    const file = data();
    const valid = staged.flatMap(doc => doc.analysis?.candidates ?? []).filter(item => item.included && !item.missing.length).map(item => item.record);
    if (!valid.length) return null;
    try { return memory.effect(file, memory.save(file, valid), valid.map(item => item.id)); } catch { return null; }
  }

  function intakePage() {
    const existing = recordIdentities(data());
    state.importSnapshot = existing;
    const review = previewChanges(state.staged);
    const ready = state.staged.flatMap(doc => doc.analysis?.candidates ?? []).filter(item => item.included && !item.missing.length).length;
    return `${headline('Universal import', 'Add business records from PDFs, images, spreadsheets, or pasted text.')}
      <section class="panel business-panel"><div class="panel-heading"><h2>Import files or text</h2></div><div class="business-body intake-inputs"><label class="intake-drop" id="intake-drop"><strong>Drop or choose files</strong><span>PDF, PNG, JPG, WebP, XLSX, CSV, TSV, or TXT</span><input type="file" id="intake-files" multiple aria-label="Choose business files" accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.csv,.tsv,.txt" ${state.busy ? 'disabled' : ''}></label><form class="business-form intake-paste" data-business-form="paste"><label>Paste text<textarea name="text" rows="5" maxlength="1300000" placeholder="Paste an order, invoice, table, or notes…" required></textarea></label><button class="button button-outline button-small" ${state.busy ? 'disabled' : ''}>Analyse text</button></form></div></section>
      ${state.staged.length ? `<section class="panel business-panel"><div class="panel-heading"><h2>Review extracted records</h2>${button('Clear inbox', 'clear-inbox')}</div><div class="business-body"><p class="muted-copy">Confirm the record type and key fields. Missing required fields stay in this inbox. Saving a specification creates a draft for separate approval.</p>
        ${state.staged.map((doc, index) => stagedDocument(doc, index, existing)).join('')}
        ${review ? `<div class="import-impact"><strong>Projected impact of this import</strong><span>${review.affected.length} linked records · ${review.raised.length} new or changed findings · ${review.cleared.length} cleared</span>${review.raised.length ? `<ul class="plain-list">${review.raised.slice(0, 4).map(issue => `<li>${esc(issue.title)}</li>`).join('')}</ul>` : ''}</div>` : ''}
        <button type="button" class="button button-dark" data-business="confirm-import" ${ready && !state.busy ? '' : 'disabled'}>Save ${ready} reviewed record${ready === 1 ? '' : 's'}</button></div></section>` : ''}`;
  }

  function stagedDocument(doc, index, existing) {
    const result = doc.analysis;
    const title = [doc.input.name, doc.input.sheet].filter(Boolean).join(' · ');
    if (result.error) return `<div class="stage-document"><strong>${esc(title)}</strong>${info(result.error, 'warn')}</div>`;
    return `<div class="stage-document"><div class="stage-heading"><div><strong>${esc(title)}</strong><p>${esc(result.classification.certainty)}${result.classification.clues.length ? ` · Matched fields: ${esc(result.classification.clues.map(key => core.fieldLabels[key]).join(', '))}` : ''}</p></div><label>Record type<select data-intake-type="${index}">${typeOptions(result.kind)}</select></label></div>
      ${doc.automationId ? `<p class="muted-copy">Automation review · ${esc(doc.reasons.join(' '))}</p>` : ''}
      ${result.notes.map(note => `<p class="muted-copy">${esc(note)}</p>`).join('')}${result.classification.certainty === 'Review classification' && !doc.input.forced ? `<p class="muted-copy">Also consider ${result.classification.alternatives.map(kind => esc(core.types[kind].name.toLowerCase())).join(' or ')}. Confirm the type and fields before including this import.</p>` : ''}
      ${result.candidates.map((item, row) => {
        const saved = existing.get(item.record.identity ?? item.record.id);
        const { changes, formats } = saved ? globalThis.RelayRevisions.compare(saved, item.record) : { changes: [], formats: [] };
        const status = item.missing.length ? `Missing ${item.missing.map(key => core.fieldLabels[key]).join(', ')}`
          : !item.included ? 'Excluded' : changes.length ? 'Updates saved record' : formats.length ? 'Equivalent formats' : saved ? 'Already saved' : 'Ready for review';
        const color = item.missing.length || changes.length ? 'amber' : item.included && !saved ? 'green' : 'muted';
        const list = entries => `<ul class="plain-list">${entries.map(entry => `<li>${esc(entry.message)}</li>`).join('')}</ul>`;
        return `<details class="stage-row" ${state.openStage === `${index}-${row}` ? 'open' : ''}><summary>${esc(item.record.label || `Record ${row + 1}`)} ${badge(status, color)}</summary>
        ${changes.length ? `<div class="import-impact"><strong>Field changes if saved</strong>${list(changes)}</div>` : ''}
        ${formats.length ? `<details class="record-revisions"><summary>Equivalent values (${formats.length})</summary>${list(formats)}</details>` : ''}
        <form class="business-form edit-form" data-business-form="stage-edit" data-doc="${index}" data-row="${row}"><div class="record-fields">${editFields(result.kind, item.record.fields, `${index}-${row}`)}</div>
        <div class="page-actions"><button class="button button-outline button-small">Apply field edits</button>${button(item.included ? 'Exclude record' : 'Include record', 'toggle-row', `data-doc="${index}" data-row="${row}"`)}</div></form></details>`;
      }).join('') || '<p>No business rows were found.</p>'}</div>`;
  }

  function recordsPage(file) {
    const result = impact(file);
    const selected = byId(file, state.selected);
    const filtered = file.records.filter(record => (!state.typeFilter || record.type === state.typeFilter) && (!state.query || core.normalize([record.label, ...Object.values(record.fields)].join(' ')).includes(core.normalize(state.query))));
    const knownSuppliers = new Set(file.records.map(record => core.supplierKey(record.fields.supplier)).filter(Boolean));
    const confirmed = file.reviewHistory.filter(item => item.status === 'Confirmed');
    const uniqueReviews = [...new Map(confirmed.map(item => [item.id, item])).values()];
    const repeats = new Map();
    for (const item of uniqueReviews) {
      const key = `${item.kind}:${core.supplierKey(item.supplier)}`;
      const entry = repeats.get(key) ?? { title: item.title, supplier: item.supplier, count: 0 };
      entry.count += 1; repeats.set(key, entry);
    }
    return `${headline('Business records', 'Keep source references, approved specifications, transactions, and review decisions together.')}
      ${changeNotice(file)}<div class="business-columns"><section class="panel business-panel"><div class="panel-heading"><h2>Record register</h2><div>${button('Add record', 'new-record')}<a class="button button-dark button-small" href="#intake">Import</a></div></div>
      <div class="business-body"><form class="business-form record-search" data-business-form="record-search"><label>Record type<select name="type">${option('', 'All records', !state.typeFilter)}${typeOptions(state.typeFilter)}</select></label><label>Search records<input name="query" value="${esc(state.query)}" placeholder="Supplier, SKU, or reference"></label><button class="button button-outline button-small">Filter</button></form>
      ${filtered.length ? `<div class="table-wrap"><table class="record-table"><thead><tr><th>Reference</th><th>Type</th><th>Source</th></tr></thead><tbody>${filtered.slice(0, 100).map(record => `<tr><td>${recordLink(record.id, summary(record))}</td><td>${esc(core.types[record.type].name)}</td><td>${esc(record.source)}</td></tr>`).join('')}</tbody></table></div>${filtered.length > 100 ? '<p class="muted-copy">Showing 100 records. Narrow the search to find another record.</p>' : ''}` : '<p class="empty-copy">No records match this view.</p>'}</div></section>
      <section class="panel business-panel"><div class="panel-heading"><h2>Business memory</h2></div><div class="business-body memory-summary"><dl><div><dt>Approved specification baselines</dt><dd>${result.specsBySku.size}</dd></div><div><dt>Suppliers in transaction history</dt><dd>${knownSuppliers.size}</dd></div><div><dt>Recorded review decisions</dt><dd>${file.reviewHistory.length}</dd></div></dl>
        <h3>Recurring confirmed findings</h3>${[...repeats.values()].some(item => item.count > 1) ? `<ul class="plain-list">${[...repeats.values()].filter(item => item.count > 1).sort((a, b) => b.count - a.count).slice(0, 6).map(item => `<li><strong>${esc(item.title)}</strong><br>${esc(item.supplier || 'Across product or order records')} · ${item.count} distinct reviewed occurrences</li>`).join('')}</ul>` : '<p class="muted-copy">Repeated issues appear after reviewers confirm distinct occurrences.</p>'}
        ${file.reviewHistory.length ? `<h3>Latest decisions</h3><ul class="plain-list">${file.reviewHistory.slice(-4).reverse().map(item => `<li>${esc(item.status)} · ${esc(item.title)}<br><small>${esc(item.author)} · ${esc(item.note)}</small></li>`).join('')}</ul>` : ''}</div></section></div>
      ${state.editing || selected ? recordDetail(file, selected, result) : ''}`;
  }

  function recordDetail(file, record, result) {
    const kind = record?.type ?? state.newType ?? 'order';
    const related = record ? result.links.filter(item => item.a === record.id || item.b === record.id) : [];
    const history = record ? file.events.filter(item => item.id === record.id).slice(-8).reverse() : [];
    const checked = record && kind !== 'receipt' && (!['invoice', 'payment', 'quote'].includes(kind) || core.currencyOf(record.fields) === 'INR');
    const supplier = core.supplierKey(record?.fields.supplier);
    const transactions = supplier ? file.records.filter(item => core.supplierKey(item.fields.supplier) === supplier) : [];
    return `<section class="panel business-panel" id="business-record-detail" tabindex="-1"><div class="panel-heading"><h2>${record ? `${esc(core.types[kind].name)} · ${esc(summary(record))}` : 'New business record'}</h2><div>${record?.type === 'order' ? button('Open in order desk', 'open-desk', `data-record-id="${esc(record.id)}"`) : ''}${record?.type === 'invoice' ? button('Verify invoice', 'open-verification', `data-record-id="${esc(record.id)}"`) : ''}${checked ? button('Open tool', 'run-legacy', `data-record-id="${esc(record.id)}"`) : ''}${record && !state.editing ? button('Edit record', 'edit-record') : ''}${button('Close', 'close-record')}</div></div><div class="business-body">
      ${state.editing ? `<form class="business-form edit-form" data-business-form="record-edit" data-record-id="${esc(record?.id)}" data-record-revision="${esc(record?.revision)}" data-record-kind="${esc(kind)}">
        ${record ? '' : `<div class="business-field"><label for="new-record-type">Record type</label><select id="new-record-type">${typeOptions(kind)}</select></div>`}<div class="record-fields">${editFields(kind, record?.fields ?? {})}</div><button class="button button-dark button-small">Save and check impact</button></form>` : `<dl class="field-readout">${Object.entries(record.fields).map(([key, value]) => `<div><dt>${esc(core.fieldLabels[key])}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`}
      ${record?.type === 'spec' && (record.approved ? `<p>${badge('Approved baseline', 'green')}</p>` : `<form class="business-form decision-form" data-business-form="approve-spec" data-record-id="${esc(record.id)}" data-record-revision="${esc(record.revision)}"><p class="muted-copy">Approve this revision to use it as the comparison baseline. Existing approvals remain active until then.</p><label>Reviewer<input name="author" maxlength="80" required></label><label>Approval note<input name="note" maxlength="500" required></label><button class="button button-outline button-small">Approve specification</button></form>`)}
      ${record?.type === 'quote' && !state.editing ? verification.quotePanel(file, record, ui) : ''}
      ${transactions.length ? `<h3 class="record-subheading">Supplier history</h3><p class="muted-copy">${transactions.filter(item => item.type === 'quote').length} quotes · ${transactions.filter(item => item.type === 'invoice').length} invoices · ${transactions.filter(item => item.type === 'payment').length} payment records</p>
        ${button('Review supplier evidence', 'open-supplier', `data-supplier="${esc(supplier)}"`)}` : ''}
      ${related.length ? `<h3 class="record-subheading">Related records</h3><ul class="plain-list">${related.slice(0, 20).map(link => { const id = link.a === record.id ? link.b : link.a; return `<li>${recordLink(id, summary(byId(file, id)))} · ${esc(link.basis)} ${badge(link.confidence, link.confidence === 'Matched' ? 'green' : 'blue')}</li>`; }).join('')}</ul>` : ''}
      ${history.length ? `<details class="record-revisions"><summary>Revision history</summary><ul class="plain-list">${history.map(event => `<li><strong>${esc(event.type)}</strong> · ${esc(new Date(event.at).toLocaleString())}${event.changed?.length ? ` · ${esc(event.changed.slice(0, 8).map(key => `${core.fieldLabels[key]}: ${event.record.fields[key] || 'cleared'}`).join(' · '))}` : ''}${event.note ? `<br>${esc(event.author)} · ${esc(event.note)}` : ''}</li>`).join('')}</ul></details>` : ''}</div></section>`;
  }

  function deskPage(file) {
    const entries = globalThis.RelayOrderDesk.build(file);
    const chosen = entries.find(entry => entry.order.id === state.deskOrder) ?? entries[0];
    const head = headline('Order desk', 'Track quoted, received, and billed quantities alongside payment and product checks.');
    if (!chosen) return `${head}<section class="panel business-panel"><div class="panel-heading"><h2>No customer orders saved</h2><a href="#intake" class="button button-dark button-small">Import orders</a></div></section>`;
    const { order, stages, findings, ledger, sharedInvoices } = chosen;
    const visibleStatus = status => badge(status, status === 'Review needed' ? 'amber' : status === 'Awaiting records' ? 'blue' : status === 'Closed' ? 'muted' : 'green');
    return `${head}<section class="panel business-panel"><div class="panel-heading"><h2>Order line</h2><div>${button('Plan suppliers', 'desk-planning', `data-record-id="${esc(order.id)}"`)}${button('Order actions', 'open-action', `data-record-id="${esc(order.id)}"`)}${button('Start handover', 'open-handover', `data-order-id="${esc(order.id)}"`)}${button('Export order brief', 'desk-export', `data-record-id="${esc(order.id)}"`)}</div></div>
      <div class="business-body desk-summary"><div class="business-form"><label>Selected order line<select id="desk-order">${entries.map(entry => option(entry.order.id, `${summary(entry.order)} · ${entry.order.fields.sku || 'SKU not entered'} · ${entry.status}`, entry.order.id === order.id)).join('')}</select></label></div>
      <div><strong>${esc(order.fields.customer || 'Customer not entered')}</strong><p>${esc(order.fields.quantity || 'Unknown')} units · Needed by ${esc(order.fields.due || 'date not entered')}</p></div>${visibleStatus(chosen.status)}</div></section>
      ${receivingPanel(file, chosen)}
      ${sharedInvoices.length ? `<section class="panel business-panel"><div class="panel-heading"><h2>Invoices covering multiple order lines</h2></div><div class="business-body">
      <p class="muted-copy">Verify each document to see its line amounts, total, and payments.</p><div class="linked-records">
      ${sharedInvoices.map(record => button(esc(record.label), 'open-verification', `data-record-id="${esc(record.id)}"`)).join('')}</div></div></section>` : ''}
      <div class="business-columns desk-stages">${stages.map(stage => `<section class="panel business-panel"><div class="panel-heading"><h2>${esc(stage.title)}</h2>${visibleStatus(stage.status)}</div><div class="business-body">
        ${stage.collected.length ? `<ul class="plain-list desk-links">${stage.collected.map(record => `<li>${esc(core.types[record.type].name)} ${recordLink(record.id, summary(record))}</li>`).join('')}</ul>` : '<p class="muted-copy">No matched records yet.</p>'}
        ${stage.gaps.length ? `<p class="muted-copy">Waiting for ${esc(stage.gaps.join(', ').toLowerCase())}.</p>` : ''}${stage.issues.length ? `<p class="muted-copy">${stage.issues.length} open finding(s).</p>` : ''}</div></section>`).join('')}</div>
      ${ledger.length ? `<section class="panel business-panel"><div class="panel-heading"><h2>Invoice and settlement totals</h2></div><div class="business-body"><div class="table-wrap"><table><thead><tr><th>Currency</th><th>Invoiced</th><th>Settled payments</th><th>Open balance</th><th>Excess paid</th></tr></thead><tbody>${ledger.map(entry => `<tr><td>${entry.currency}</td>${['invoiced','paid','open','excess'].map(key => `<td>${esc(core.money(entry[key], entry.currency))}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="muted-copy">Uses linked invoices and settled payments in the same currency. Open and excess amounts are calculated per invoice.</p></div></section>` : ''}
      <section class="panel business-panel"><div class="panel-heading"><h2>Open findings for this order</h2></div><div class="business-body">${findings.length ? `<div class="auto-list">${findings.map(issue => `<article class="auto-queue-row"><div><h3>${esc(issue.title)}</h3><p>${esc(issue.evidence[0])}</p></div>${button('Open finding', 'desk-issue', `data-issue-id="${esc(issue.id)}"`)}</article>`).join('')}</div>` : '<p class="muted-copy">No open findings among the linked records.</p>'}</div></section>`;
  }

  function receivingPanel(file, entry) {
    const { order, receiving, receipts } = entry;
    const suppliers = [...new Set([...receipts, ...entry.stages.flatMap(stage => stage.collected)].map(record => record.fields.supplier).filter(Boolean))];
    const draft = state.receiptDraft?.order === order.id ? state.receiptDraft : {};
    const reference = order.fields.orderId && order.fields.sku;
    return `<section class="panel business-panel" id="goods-receiving"><div class="panel-heading"><h2>Goods receiving</h2><div>${reference ? button('Record delivery', 'receipt-form', `data-order-id="${esc(order.id)}"`) : button('Complete order details', 'record', `data-record-id="${esc(order.id)}"`)}</div></div>
      <div class="business-body">${receiving.length ? `<div class="table-wrap"><table><thead><tr><th>Supplier</th><th>Accepted</th><th>Rejected</th><th>Billed</th><th>Billing above receipts</th><th>Check</th></tr></thead>
        <tbody>${receiving.map(row => `<tr><td>${esc(row.supplier)}</td>${['accepted', 'rejected', 'billed', 'unmatched'].map(key => `<td>${esc(row[key] ?? 'Unknown')}</td>`).join('')}<td>${esc(row.status)}</td></tr>`).join('')}</tbody></table></div>
        <div class="linked-records">${receipts.map(record => recordLink(record.id, summary(record))).join('')}</div>` : '<p class="muted-copy">Record a delivery to compare accepted units with supplier invoices for this order line.</p>'}
      ${reference && state.receiptOrder === order.id ? `<form class="business-form edit-form delivery-form" data-business-form="record-delivery" data-order-id="${esc(order.id)}" data-revision="${order.revision}">
        ${state.receiptInvoice ? `<p class="muted-copy">Delivery evidence for invoice ${esc(summary(byId(file, state.receiptInvoice)))}. Enter the accepted and rejected counts from the receipt.</p>` : ''}
        <div class="record-fields"><label>Delivery reference<input name="receiptId" required maxlength="100" value="${esc(draft.receiptId)}"></label>
        <label>Delivery supplier<input name="supplier" list="receiving-suppliers" required maxlength="160" value="${esc(draft.supplier)}"></label>
        <label>Accepted units<input name="accepted" type="number" min="0" step="1" required value="${esc(draft.accepted)}"></label>
        <label>Rejected units<input name="rejected" type="number" min="0" step="1" value="${esc(draft.rejected ?? '0')}"></label>
        <label>Delivery date<input name="date" type="date" required value="${esc(draft.date || actions.today())}"></label>
        <label>Received by<input name="receiver" maxlength="80" value="${esc(draft.receiver)}"></label></div>
        <datalist id="receiving-suppliers">${suppliers.map(name => `<option value="${esc(name)}"></option>`).join('')}</datalist>
        <div class="page-actions"><button class="button button-dark button-small">Save goods receipt</button>${button('Cancel', 'receipt-cancel')}</div></form>` : ''}</div></section>`;
  }

  function quotesFor(file, order) {
    if (!order) return [];
    const ids = new Set(impact(file).links.filter(link => link.confidence === 'Matched' && (link.a === order.id || link.b === order.id)).map(link => link.a === order.id ? link.b : link.a));
    return file.records.filter(item => item.type === 'quote' && ids.has(item.id));
  }

  function planningPage(file) {
    const orders = file.records.filter(record => record.type === 'order');
    const chosen = orders.find(record => record.id === state.planOrder) ?? orders[0];
    const quotes = quotesFor(file, chosen);
    const head = headline('Scenario planning', 'Compare supplier quotes or find a split that can cover the order.');
    if (!chosen) return `${head}<section class="panel business-panel"><div class="panel-heading"><h2>No customer orders saved</h2><a href="#intake" class="button button-dark button-small">Import orders</a></div></section>`;
    return `${head}<section class="panel business-panel"><div class="business-body desk-summary"><div class="business-form business-field"><label for="plan-order">Order line</label><select id="plan-order">${orders.map(record => option(record.id, [summary(record), record.fields.sku].filter(Boolean).join(' · '), record.id === chosen.id)).join('')}</select></div><div><strong>${esc(chosen.fields.customer || 'Customer not entered')}</strong><p>${esc(chosen.fields.quantity || 'Unknown')} units · Needed by ${esc(chosen.fields.due || 'date not entered')}</p></div></div></section>
      ${allocationPanel(file, chosen, quotes)}
      <section class="panel business-panel"><div class="panel-heading"><h2>Supplier comparison</h2></div><div class="business-body"><form class="business-form edit-form" data-business-form="scenario">
      <input type="hidden" name="order" value="${esc(chosen.id)}"><div class="record-fields"><label>Units needed<input name="quantity" type="number" min="1" step="1" value="${esc(state.planQuantity ?? chosen.fields.quantity)}" required></label><label>Order placement date<input name="start" type="date" value="${esc(state.planDate || actions.today())}" required></label>
      <label>Current quote<select name="quote">${quotes.map((record, i) => option(record.id, `${summary(record)} · ${record.fields.supplier}`, state.planQuote ? state.planQuote === record.id : i === 0)).join('')}</select></label>
      <label>Alternative quote<select name="alternative">${quotes.map((record, i) => option(record.id, `${summary(record)} · ${record.fields.supplier}`, state.planAlternative ? state.planAlternative === record.id : i === 1)).join('')}</select></label></div>
      <p class="muted-copy">Uses the saved prices and fees. Business-day estimates exclude weekends and use no holiday calendar.</p><button class="button button-dark button-small" ${quotes.length >= 2 ? '' : 'disabled'}>Compare scenarios</button>${quotes.length < 2 ? '<p class="muted-copy">Add two supplier quotes with the same purchase order and SKU.</p>' : ''}</form>
      ${state.scenario?.version === file.version ? scenarioReport(state.scenario) : state.scenario ? '<p class="muted-copy">Records changed. Run the comparison again for current totals.</p>' : ''}</div></section>`;
  }

  function allocationPanel(file, order, quotes) {
    const input = state.allocationInput ?? {};
    const included = input.ids ? new Set(input.ids) : null;
    const output = state.allocation;
    return `<section class="panel business-panel"><div class="panel-heading"><h2>Supplier allocation</h2>${output?.version === file.version && output.result.best ? button('Export allocation', 'export-allocation') : ''}</div><div class="business-body">
      ${quotes.length ? `<form class="business-form edit-form" data-business-form="allocation"><input type="hidden" name="order" value="${esc(order.id)}">
        <div class="record-fields allocation-fields"><label>Units to allocate<input name="quantity" type="number" min="1" step="1" value="${esc(input.quantity ?? order.fields.quantity)}" required></label>
        <label>Placement date<input name="start" type="date" value="${esc(input.start ?? actions.today())}" required></label>
        <div class="business-field"><label for="allocation-limit">Maximum suppliers</label><select id="allocation-limit" name="limit">${[1, 2, 3].map(n => option(n, n, n === (input.limit ?? 2))).join('')}</select></div></div>
        <details class="allocation-quotes" ${quotes.length > sourcing.maxQuotes ? 'open' : ''}><summary>Choose quotes (${quotes.length})</summary>${quotes.length > 1 ? `<div class="allocation-selection">${button('Select all', 'allocation-select', 'data-value="all"')}${button('Clear selection', 'allocation-select')}</div>` : ''}<div class="allocation-checks">${quotes.map(record => `<label><input type="checkbox" name="quotes" value="${esc(record.id)}" ${!included || included.has(record.id) ? 'checked' : ''}><span>${esc(record.fields.supplier)} · ${esc(summary(record))}</span></label>`).join('')}</div></details>
        <p class="muted-copy">Ranks plans by approved specification coverage, then delivered cost. Each supplier contributes one quote.</p>
        <button class="button button-dark button-small">Find allocation</button></form>` : '<p class="muted-copy">Save a supplier quote with the order reference and SKU to build a plan.</p>'}
      ${output?.version === file.version ? allocationReport(output) : output ? '<p class="muted-copy">Records changed. Run the allocation again for current totals.</p>' : ''}</div></section>`;
  }

  function allocationReport(output) {
    const { result, disruption } = output;
    const { best, single, saving, contribution } = result;
    const used = new Set(best?.allocations.map(row => row.quote.id) ?? []);
    const checks = result.offers.filter(offer => !used.has(offer.quote.id) && (offer.blocked.length || offer.available < result.quantity));
    const money = cents => core.money(cents, best.cost.currency);
    return `<div class="scenario-output allocation-output" aria-live="polite">
      ${best ? `<strong>${esc(money(best.cost.cents))} estimated delivered · ${result.quantity} units · ${best.allocations.length} supplier${best.allocations.length === 1 ? '' : 's'}</strong>
        ${saving > 0 ? `<p>${esc(money(saving))} less than the best single-supplier plan.</p>` : ''}
        ${single && best.allocations.length > 1 ? `<p>Best single-supplier estimate · ${esc(single.allocations[0].quote.fields.supplier)} · ${esc(money(single.cost.cents))}</p>` : ''}
        ${!single && best.allocations.length > 1 ? '<p>The selected quotes can cover the order together.</p>' : ''}
        <div class="table-wrap"><table><thead><tr><th>Quote</th><th>Units</th><th>Unit price</th><th>Freight</th><th>Delivered cost</th><th>Estimated arrival</th></tr></thead><tbody>${best.allocations.map(row => `<tr>
          <td>${recordLink(row.quote.id, `${row.quote.fields.supplier} · ${summary(row.quote)}`)}${row.caveats.length ? `<small>${esc(row.caveats.join(' · '))}</small>` : ''}</td><td>${row.units}</td><td>${esc(money(row.unit))}</td><td>${esc(money(row.fees))}</td><td>${esc(money(row.cost))}</td><td>${esc(row.eta)}</td></tr>`).join('')}</tbody></table></div>
        ${contribution ? `<p>Estimated contribution · ${esc(money(contribution.cents))}</p>` : ''}
        <p class="muted-copy">${!result.hasBaseline ? 'Confirm technical compatibility against an approved specification. ' : ''}Confirm stock and delivery before ordering. Estimates use listed costs and exclude holidays.</p>
        <form class="business-form record-search action-form" data-business-form="allocation-disruption">
          <div class="business-field"><label for="disruption-supplier">If a supplier becomes unavailable</label><select id="disruption-supplier" name="supplier">
          ${best.allocations.map(row => option(row.supplier, row.quote.fields.supplier, row.supplier === disruption?.supplier)).join('')}</select></div>
          <button class="button button-outline button-small">Test supplier disruption</button></form>${disruption ? disruptionReport(best, disruption) : ''}`
        : `<strong>No allocation calculated</strong><ul class="plain-list">${result.problems.map(problem => `<li>${esc(problem)}</li>`).join('')}</ul>`}
      ${checks.length ? `<details class="record-revisions"><summary>Quote checks (${checks.length})</summary><ul class="plain-list">${checks.slice(0, 24).map(offer => `<li>${recordLink(offer.quote.id, `${offer.quote.fields.supplier} · ${summary(offer.quote)}`)} · ${esc(offer.blocked.join(' · ') || `Can supply ${offer.available} of ${result.quantity} units on its own`)}</li>`).join('')}</ul>${checks.length > 24 ? '<p>Review a smaller quote selection to see the remaining checks.</p>' : ''}</details>` : ''}</div>`;
  }

  function disruptionReport(baseline, disruption) {
    const alternative = disruption.result.best;
    const money = value => core.money(value.cents, value.currency);
    const comparable = alternative?.cost.currency === baseline.cost.currency;
    const difference = comparable ? alternative.cost.cents - baseline.cost.cents : null;
    return `<div class="receipt-checks"><h3>Hypothetical · ${esc(disruption.name)} unavailable</h3>
      ${alternative ? `<p>Alternative delivered estimate · <strong>${esc(money(alternative.cost))}</strong>${difference !== null ? ` · ${esc(money({ cents: Math.abs(difference), currency: baseline.cost.currency }))} ${difference > 0 ? 'higher' : difference < 0 ? 'lower' : 'difference'}` : ''}</p>
        <ul class="plain-list">${alternative.allocations.map(row => `<li>${recordLink(row.quote.id, row.quote.fields.supplier)} · ${row.units} units · estimated ${esc(row.eta)}</li>`).join('')}</ul>`
        : `<p>No remaining selected plan covers the full order on time under the recorded terms.</p><ul class="plain-list">${disruption.result.problems.map(problem => `<li>${esc(problem)}</li>`).join('')}</ul>`}</div>`;
  }

  function scenarioReport(report) {
    const { result, first, second } = report;
    const present = value => value ? core.money(value.cents, value.currency) : 'Not comparable';
    const days = value => value === null ? 'Unknown' : value > 0 ? `${value} day(s) late` : 'Within due date';
    return `<div class="scenario-output"><strong>${result.difference ? `${esc(present({ ...result.difference, cents: Math.abs(result.difference.cents) }))} ${result.difference.cents > 0 ? 'more for the alternative' : result.difference.cents < 0 ? 'less for the alternative' : 'difference'}` : 'Cost difference unavailable'}</strong>${result.orderValue ? `<p>Order value for these units · ${esc(present(result.orderValue))}</p>` : ''}<div class="table-wrap"><table><thead><tr><th>Quote</th><th>Delivered cost</th><th>Shortfall</th><th>Lead time outcome</th><th>Estimated contribution</th></tr></thead><tbody>${[[first, result.first, result.quote], [second, result.second, result.alternative]].map(([record, cost, plan], index) => `<tr><td>${esc(record.fields.supplier)}</td><td>${esc(present(cost))}</td><td>${plan.shortage === null ? 'Unknown' : plan.shortage}</td><td>${days(plan.daysLate)}</td><td>${esc(present(result.contribution[index]))}</td></tr>`).join('')}</tbody></table></div><p class="muted-copy">Contribution uses order value less quoted delivered cost, before other costs and taxes.</p></div>`;
  }

  function render(view) {
    loaded();
    if (state.mode === 'work' && !state.data) return '<p role="status">Loading local business records…</p>';
    const file = data();
    const content = { 'my-work': () => globalThis.RelayMyWork.render(file, ui, state), desk: deskPage, impact: impactPage, actions: actionPage, intake: intakePage, records: recordsPage, planning: planningPage,
      handover: () => shiftBoard.render(file, ui, state), guides: () => guides.render(file, ui, state),
      verification: () => verification.render(file, ui, state), commitments: () => commitments.render(file, ui, state),
      suppliers: () => globalThis.RelaySuppliers.render(file, ui, state) }[view](file);
    return `<div class="business-view" aria-busy="${state.busy}">${state.error ? info(state.error, 'warn') : ''}${state.notice ? info(state.notice) : ''}${state.busy ? info('Processing local records…') : ''}${content}</div>`;
  }

  function renderOverview() {
    loaded();
    const filter = state.attentionFilter;
    const file = state.mode === 'example' ? state.sample : state.data;
    const date = actions.today();
    if (file && (attentionCache?.file !== file || attentionCache?.date !== date)) {
      attentionCache = { file, date, result: globalThis.RelayAttention.build(file, { date }) };
    }
    const { rows, sections } = attentionCache?.file === file && file ? attentionCache.result : { rows: [], sections: [] };
    const selected = rows.filter(row => filter === 'All' || row.group === filter);
    const labels = { 'open-verification': 'Verify invoice', 'open-action': 'Open action', 'open-commitment': 'Review commitment',
      'open-brief': 'Read handover', 'open-supplier': 'View supplier evidence' };
    const renderRow = row => {
      const key = { 'open-verification': 'record-id', 'open-action': 'issue-id', 'open-commitment': 'commitment-id', 'open-brief': 'brief-id',
        'open-supplier': 'supplier' }[row.route];
      const tone = row.rank <= 1 ? 'amber' : row.rank <= 2 ? 'blue' : 'muted';
      return `<li class="attention-row" data-attention-row="${esc(row.key)}"><div class="attention-main"><div class="attention-meta">${badge(row.status, tone)}
        ${row.context ? `<span>${esc(row.context)}</span>` : ''}</div><h3>${esc(row.title)}</h3><p>${esc(row.detail)}</p>
        ${row.exposure ? `<small>${esc(row.exposure.label)} · ${esc(core.money(row.exposure.cents, row.exposure.currency))}</small>` : ''}</div>
        ${row.route === 'automation' ? '<a class="button button-outline button-small" href="#automation">Review imports</a>'
          : button(labels[row.route], row.route, `data-${key}="${esc(row.id)}"`)}
        </li>`;
    };
    return `<section class="panel attention-panel" aria-labelledby="attention-title"><div class="panel-heading"><h2 id="attention-title">Needs attention</h2>
      <div class="page-actions">${state.mode === 'example' ? `${badge('Example workspace', 'blue')} ${button('Return to working records', 'mode')}`
        : button('Try a linked example', 'mode')}<a class="button button-outline button-small" href="#my-work">My work</a></div></div>
      <div class="attention-body">${state.error ? info(state.error, 'warn') : ''}
      ${state.data || state.mode === 'example' ? `${rows.length ? `<div class="filters attention-tabs" role="group" aria-label="Filter work priorities">
        ${sections.map(section => `<button class="filter ${section === filter ? 'active' : ''}" type="button" data-business="attention-filter"
          data-value="${esc(section)}" aria-pressed="${section === filter}">${esc(section)}
          <span>${section === 'All' ? rows.length : rows.filter(row => row.group === section).length}</span></button>`).join('')}</div>` : ''}
        ${selected.length ? `<ul class="attention-list">${selected.slice(0, state.attentionLimit).map(renderRow).join('')}</ul>`
          : '<p class="attention-empty">Nothing needs attention in this view. Imported records and saved follow-ups are checked here.</p>'}
        ${selected.length > state.attentionLimit ? `<div class="attention-more">${button('Show more priorities', 'attention-more')}</div>` : ''}`
        : '<p class="attention-empty" role="status">Loading local work priorities…</p>'}</div></section>`;
  }

  function findRecords(query) {
    loaded();
    const searchable = value => String(value ?? '').normalize('NFKC').toLocaleLowerCase().replace(/[^\p{Letter}\p{Mark}\p{Number}]+/gu, ' ').trim();
    const input = searchable(query);
    if (input.length < 2) return [];
    const file = state.mode === 'example' ? state.sample : state.data;
    if (!file) return [];
    if (searchCache?.file !== file) {
      const index = file.records.map(record => {
        const f = record.fields;
        const lines = record.type === 'invoice' && f.invoiceItems ? core.invoiceDetails(record).rows : [];
        const references = [record.label, f.invoiceId, f.orderId, f.sku, f.quoteId, f.receiptId, f.paymentId,
          ...lines.flatMap(({ fields }) => [fields.orderId, fields.sku, fields.quoteId])].filter(Boolean);
        const compact = value => searchable(value).replaceAll(' ', '');
        const description = [core.types[record.type]?.name, f.supplier || f.customer, f.sku].filter(Boolean).join(' · ');
        return { id: record.id, title: summary(record), details: description, direct: compact(record.label),
          refs: [...new Set(references.map(compact))], text: searchable([description, f.title, ...references].filter(Boolean).join(' ')),
          updated: record.updated || '' };
      });
      searchCache = { file, index };
    }
    const words = input.split(' '), compact = input.replaceAll(' ', '');
    const matches = [];
    for (const row of searchCache.index) {
      const score = row.direct === compact ? 4 : row.refs.includes(compact) ? 3 : row.refs.some(ref => ref.startsWith(compact)) ? 2
        : words.every(word => row.text.includes(word)) ? 1 : 0;
      if (score) matches.push({ ...row, score });
    }
    return matches.sort((a, b) => b.score - a.score || b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title)).slice(0, 8);
  }
  function stage(input, forced) {
    const analysis = intake.inspect(input, forced);
    const selected = analysis.classification?.certainty !== 'Review classification' || Boolean(forced);
    analysis.candidates?.forEach(item => { item.included = selected; });
    return { input, analysis };
  }
  function fromTool(inputs) {
    state.staged.push(...inputs.map(input => stage(input, input.forced)));
    host.navigate('intake');
  }
  function reviewAutomation(ticket) {
    if (state.mode === 'example' && state.staged.length) throw new Error('Save or clear the example import before opening a working record.');
    if (state.mode === 'example') { state.mode = 'work'; state.effect = null; state.selected = ''; }
    const index = state.staged.findIndex(doc => doc.automationId === ticket.id);
    if (index < 0) {
      state.staged.push({ input: ticket.input, analysis: structuredClone(ticket.analysis), automationId: ticket.id, reasons: ticket.reasons ?? [] });
      state.openStage = `${state.staged.length - 1}-0`;
    } else state.openStage = `${index}-0`;
    host.navigate('intake');
  }
  async function files(list) {
    if (!list.length || state.busy) return;
    state.error = ''; state.notice = ''; state.busy = true; refresh();
    for (const file of Array.from(list).slice(0, 12)) {
      try {
        const inputs = /\.xlsx$/i.test(file.name) ? await intake.workbook(file) : [{ name: file.name, ...(await host.read(file)) }];
        state.staged.push(...inputs.map(input => stage(input)));
      } catch (error) { state.staged.push({ input: { name: file.name }, analysis: { error: error.message } }); }
    }
    if (list.length > 12) state.notice = 'The first 12 files were read. Add the remaining files in another batch.';
    state.busy = false; refresh();
  }

  function focusDetail() { document.getElementById('business-record-detail')?.focus(); }
  function focusCard(attribute, id, page) {
    setTimeout(() => {
      if (host.route() !== page) return;
      const card = [...document.querySelectorAll(`[data-${attribute}]`)].find(node => node.getAttribute(`data-${attribute}`) === id);
      card?.querySelector('summary')?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: 'start' });
    }, 60);
  }

  function requireRecordVersion(file, id, revision) {
    const record = byId(file, id);
    if (record && (record.revision ?? 0) === Number(revision)) return;
    const error = new Error('A newer version was saved while this form was open. Your draft is still here. Reload the saved record before applying your edits.');
    error.name = 'StaleRecordError';
    throw error;
  }

  async function reloadRecord() {
    try { if (state.mode === 'work') state.data = await memory.load('work'); }
    catch (error) { announce(error.message); return; }
    state.error = '';
    refresh();
    focusDetail();
  }

  function applyStagedEdits(form, include = false) {
    const { doc, row } = form.dataset;
    const result = state.staged[doc].analysis;
    const item = result.candidates[row];
    const fields = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key.split(':')[1], value]));
    item.record = core.makeRecord(result.kind, fields, item.record.source);
    item.missing = core.missing(result.kind, fields);
    if (include) item.included = true;
    state.openStage = `${doc}-${row}`;
  }

  function click(element) {
    const action = element.dataset.business;
    if ((state.busy || state.commitmentBusy) && ['mode', 'confirm-import', 'clear-inbox', 'toggle-row'].includes(action)) return;
    const file = data();
    switch (action) {
      case 'mode':
        if (state.staged.length) { state.error = 'Save or clear the current import before switching workspaces.'; refresh(); return; }
        state.mode = state.mode === 'work' ? 'example' : 'work'; state.sample ??= memory.example({ team: true });
        Object.assign(state, { selected: '', editing: false, effect: null, openIssue: '', issueFilter: 'Open', error: '', notice: '', scenario: null,
          deskOrder: null, planOrder: null, planQuantity: null, planQuote: null, planAlternative: null, planDate: null, allocationInput: null, allocation: null,
          actionOrder: '', actionOwner: '', openAction: '', actionFilter: 'Active', handoverDraft: null, handoverOrder: '', handoverIssue: '',
          handoverOpen: '', guideTopic: '', guideQuery: '', receiptDraft: null, receiptOrder: '', receiptInvoice: '', workPerson: state.mode === 'example' ? 'Mira Shah' : savedPerson(),
          workFilter: 'My assignments', verificationId: state.mode === 'example' ? state.sample.records.find(item => item.label === 'IND-831')?.id : '',
          verificationPolicyOpen: false, commitmentSource: null, commitmentProposals: null,
          commitmentDraft: null, commitmentOpen: '', supplierProfile: '', attentionFilter: 'All', attentionLimit: 6 }); refresh(); break;
      case 'attention-filter': {
        const value = element.dataset.value;
        state.attentionFilter = value; state.attentionLimit = 6; refresh();
        [...document.querySelectorAll('[data-business="attention-filter"]')].find(button => button.dataset.value === value)?.focus({ preventScroll: true });
        break;
      }
      case 'attention-more': {
        const index = state.attentionLimit;
        state.attentionLimit += 6; refresh();
        document.querySelectorAll('.attention-row')[index]?.querySelector('button, a')?.focus();
        break;
      }
      case 'open-commitment':
        state.commitmentOpen = element.dataset.commitmentId; state.notice = ''; state.error = ''; host.navigate('commitments');
        focusCard('commitment', state.commitmentOpen, 'commitments'); break;
      case 'record': state.selected = element.dataset.recordId; state.editing = false; state.notice = ''; host.navigate('records'); setTimeout(focusDetail, 80); break;
      case 'reload-record': void reloadRecord(); break;
      case 'open-desk': state.deskOrder = element.dataset.recordId; host.navigate('desk'); break;
      case 'open-verification': state.verificationId = element.dataset.recordId; state.notice = ''; state.error = ''; host.navigate('verification'); break;
      case 'open-supplier': state.supplierProfile = element.dataset.supplier; state.notice = ''; state.error = ''; host.navigate('suppliers'); break;
      case 'sample-receipt':
        if (state.mode !== 'example' || byId(file, state.verificationId)?.label !== 'IND-831') break;
        commit(current => {
          const invoice = byId(current, state.verificationId);
          const receipt = core.makeRecord('receipt', { ...invoice.fields, receiptId: 'GR-222', accepted: '2', rejected: '0', receiver: 'Mira Shah' }, 'Example follow-up receipt');
          return memory.save(current, [receipt]);
        }, () => { state.notice = 'Two newly accepted units were added to the sample. The approval checkpoint has been recalculated.'; });
        break;
      case 'commitment-pick': state.commitmentDraft = state.commitmentProposals?.[Number(element.dataset.index)] ?? null; refresh(); break;
      case 'desk-planning': Object.assign(state, { planOrder: element.dataset.recordId, planQuantity: null, planQuote: null, planAlternative: null,
        scenario: null, allocationInput: null, allocation: null }); host.navigate('planning'); break;
      case 'desk-issue': {
        state.openIssue = element.dataset.issueId;
        state.issueFilter = element.dataset.reviewed === 'true' ? 'Reviewed' : 'Open';
        host.navigate('impact');
        focusCard('issue', state.openIssue, 'impact');
        break;
      }
      case 'open-action': {
        Object.assign(state, { openAction: element.dataset.issueId ?? '', actionOrder: element.dataset.recordId ?? '',
          actionFilter: element.dataset.issueId ? 'All' : 'Active', actionOwner: '', notice: '', error: '' });
        host.navigate('actions');
        if (state.openAction) focusCard('action-row', state.openAction, 'actions');
        break;
      }
      case 'action-filter': state.actionFilter = element.dataset.value; refresh(); break;
      case 'work-filter': state.workFilter = element.dataset.value; refresh(); break;
      case 'open-brief': state.handoverOpen = element.dataset.briefId; state.notice = ''; host.navigate('handover');
        focusCard('handover', state.handoverOpen, 'handover'); break;
      case 'receipt-form':
        state.receiptOrder = element.dataset.orderId; state.receiptInvoice = ''; refresh(); document.querySelector('.delivery-form input')?.focus(); break;
      case 'receipt-from-invoice': {
        const { orderId, invoiceId } = element.dataset;
        const invoice = byId(file, invoiceId);
        if (invoice?.type !== 'invoice' || byId(file, orderId)?.type !== 'order') break;
        Object.assign(state, { deskOrder: orderId, receiptOrder: orderId, receiptInvoice: invoiceId, notice: '', error: '',
          receiptDraft: { order: orderId, supplier: invoice.fields.supplier } });
        host.navigate('desk');
        setTimeout(() => { if (host.route() === 'desk') document.querySelector('.delivery-form input')?.focus(); }, 60);
        break;
      }
      case 'receipt-cancel': {
        const invoiceId = state.receiptInvoice;
        Object.assign(state, { receiptOrder: '', receiptDraft: null, receiptInvoice: '' });
        if (invoiceId) { state.verificationId = invoiceId; host.navigate('verification'); }
        else refresh();
        break;
      }
      case 'open-handover': {
        const issue = element.dataset.issueId ?? '';
        const issueIds = [...new Set([...(state.handoverDraft?.issueIds ?? []), issue].filter(Boolean))];
        Object.assign(state, { handoverDraft: { ...state.handoverDraft, issueIds }, handoverIssue: issue,
          handoverOrder: element.dataset.orderId ?? '', notice: '', error: '' });
        host.navigate('handover');
        break;
      }
      case 'handover-all': {
        state.handoverDraft = shiftBoard.draftFrom(element.closest('form'));
        state.handoverOrder = '';
        refresh();
        break;
      }
      case 'handover-export': {
        const brief = handover.build(file).briefs.find(item => item.id === element.dataset.briefId);
        if (brief) host.export('relay-shift-handover.csv', shiftBoard.exportRows(brief, file));
        break;
      }
      case 'open-guide':
        Object.assign(state, { guideTopic: guides.topicFor(element.dataset.kind), guideQuery: '', notice: '', error: '' });
        host.navigate('guides');
        break;
      case 'all-actions': Object.assign(state, { actionOrder: '', actionOwner: '', openAction: '' }); refresh(); break;
      case 'export-actions': {
        const rows = visibleActions(actionRows(file));
        host.export('relay-action-queue.csv', [['Finding', 'Priority', 'Action status', 'Assignee', 'Due', 'Order lines', 'Source status', 'Currency', 'Exposure amount', 'Recommended action', 'Latest note'],
          ...rows.map(row => [row.issue.title, row.priority, actionStatus(row), row.task?.assignee ?? '', row.task?.due ?? '', row.orderIds.map(id => summary(byId(file, id))).join(' | '),
            row.cleared ? 'Cleared' : row.issue.decision?.status || row.issue.certainty, row.issue.exposure?.currency ?? '',
            row.issue.exposure ? row.issue.exposure.cents / 100 : '', row.issue.action, row.task?.note ?? ''])]);
        break;
      }
      case 'export-allocation': {
        const output = state.allocation;
        if (output?.version !== file.version || !output.result.best) break;
        const { cost, allocations } = output.result.best;
        const order = byId(file, output.orderId);
        const heading = ['Order', 'SKU', 'Placement date', 'Supplier', 'Quote', 'Units', 'Currency', 'Unit price', 'Freight', 'Delivered cost', 'Estimated arrival', 'Confirm before ordering'];
        host.export('relay-supplier-allocation.csv', [heading, ...allocations.map(offer => [order.label, order.fields.sku, output.start,
          offer.quote.fields.supplier, summary(offer.quote), offer.units, cost.currency, offer.unit / 100, offer.fees / 100, offer.cost / 100, offer.eta, offer.caveats.join(' | ')])]);
        break;
      }
      case 'allocation-select': {
        for (const input of element.closest('form').querySelectorAll('input[name="quotes"]')) input.checked = element.dataset.value === 'all';
        break;
      }
      case 'desk-export': {
        const entry = globalThis.RelayOrderDesk.build(file).find(item => item.order.id === element.dataset.recordId);
        if (!entry) break;
        const heading = ['Order', 'SKU', 'Section', 'Status', 'Details'];
        const row = (section, status, details) => [entry.order.label, entry.order.fields.sku ?? '', section, status, details];
        const stages = entry.stages.map(stage => row(stage.title, stage.status, [stage.collected.map(summary).join(', '), stage.gaps.length ? `Waiting for ${stage.gaps.join(', ')}` : ''].filter(Boolean).join(' · ')));
        const findings = entry.findings.map(issue => row(issue.title, issue.certainty, `${issue.evidence.join(' | ')} · ${issue.action}`));
        const totals = entry.ledger.map(total => row('Invoice and settlement totals', total.currency, ['invoiced', 'paid', 'open', 'excess'].map(key => `${key}: ${core.money(total[key], total.currency)}`).join(' · ')));
        const deliveries = entry.receiving.map(summary => row('Goods receiving', summary.status,
          `${summary.supplier} · Accepted ${summary.accepted ?? 'unknown'} · Rejected ${summary.rejected ?? 'unknown'} · Billed ${summary.billed ?? 'unknown'} · Billing above receipts ${summary.unmatched ?? 'unknown'}`));
        host.export('relay-order-brief.csv', [heading, row('Order desk', entry.status, entry.order.fields.customer || ''), ...stages, ...totals, ...deliveries, ...findings]);
        break;
      }
      case 'issue-filter': state.issueFilter = element.dataset.value; refresh(); break;
      case 'report': {
        const fields = ['Finding', 'Evidence status', 'Exposure type', 'Currency', 'Amount', 'Evidence', 'Recommended action', 'Case decision', 'Reviewer', 'Note'];
        host.export('relay-business-findings.csv', [fields, ...impact(file).issues.map(item => [item.title, item.certainty, item.exposure?.label ?? '', item.exposure?.currency ?? '', item.exposure ? item.exposure.cents / 100 : '', item.evidence.join(' | '), item.action, item.decision?.status ?? '', item.decision?.author ?? '', item.decision?.note ?? ''])]);
        break;
      }
      case 'dismiss-effect': state.effect = null; refresh(); break;
      case 'clear-inbox': state.staged = []; state.error = ''; refresh(); break;
      case 'toggle-row': {
        const { doc, row } = element.dataset;
        const item = state.staged[doc].analysis.candidates[row];
        item.included = !item.included; state.openStage = `${doc}-${row}`; refresh(); break;
      }
      case 'confirm-import': {
        const drafts = [...document.querySelectorAll('form[data-business-form="stage-edit"][data-dirty]')];
        if (drafts.length) {
          drafts.forEach(form => applyStagedEdits(form));
          state.error = ''; state.notice = 'Your edits are now in the preview. Check the updated fields before saving.';
          refresh(); announce(state.notice); document.querySelector('[data-business="confirm-import"]')?.focus({ preventScroll: true });
          break;
        }
        const rows = state.staged.flatMap(doc => doc.analysis?.candidates ?? []).filter(item => item.included && !item.missing.length).map(item => item.record);
        if (!rows.length) return;
        const duplicateRows = new Map();
        for (const row of rows) {
          const previous = duplicateRows.get(row.id);
          if (previous && JSON.stringify(previous.fields) !== JSON.stringify(row.fields)) {
            state.error = `Conflicting values were extracted for ${row.label}. Exclude one copy or edit the records before saving.`; refresh(); return;
          }
          duplicateRows.set(row.id, row);
        }
        const reviewed = state.staged.filter(doc => doc.automationId && doc.analysis.candidates?.some(item => item.included && !item.missing.length)).map(doc => doc.automationId);
        const snapshot = state.importSnapshot;
        commit(current => {
          const existing = recordIdentities(current);
          for (const record of duplicateRows.values()) {
            const key = record.identity ?? record.id;
            const earlier = snapshot?.get(key), latest = existing.get(key);
            if (latest?.id !== earlier?.id || latest?.revision !== earlier?.revision) {
              const error = new Error(`The saved version of ${record.label} changed. Review the updated import preview before saving.`);
              error.name = 'StaleImportError';
              throw error;
            }
          }
          return globalThis.RelayAutomation.resolve(memory.save(current, [...duplicateRows.values()]), reviewed, 'Saved');
        }, (before, after) => {
          state.effect = memory.effect(before, after, rows.map(record => record.id));
          state.notice = before.version === after.version ? 'These records were already saved. No revisions were added.' : `${duplicateRows.size} reviewed record(s) processed.`;
          for (const doc of state.staged) if (doc.analysis?.candidates) doc.analysis.candidates = doc.analysis.candidates.filter(item => !item.included || item.missing.length);
          state.staged = state.staged.filter(doc => doc.analysis.error || doc.analysis.candidates.length);
          if (!state.staged.length && host.route() === 'intake') host.navigate('impact');
        });
        break;
      }
      case 'new-record': state.selected = ''; state.editing = true; state.newType = 'order'; refresh(); focusDetail(); break;
      case 'edit-record': state.editing = true; refresh(); focusDetail(); break;
      case 'close-record': state.selected = ''; state.editing = false; refresh(); break;
      case 'run-legacy': { const record = byId(file, element.dataset.recordId); if (record) host.legacy(record, file); break; }
    }
  }

  function onChange(target) {
    if (target.id === 'intake-files') { void files(Array.from(target.files)); return true; }
    if (target.dataset.intakeType !== undefined) {
      const index = Number(target.dataset.intakeType);
      const doc = state.staged[index];
      if (doc.automationId) {
        const kind = target.value;
        doc.analysis.kind = kind;
        doc.analysis.candidates = doc.analysis.candidates.map(item => ({ ...item, record: core.makeRecord(kind, item.record.fields, item.record.source), missing: core.missing(kind, item.record.fields) }));
      } else state.staged[index] = stage(doc.input, target.value);
      refresh(); return true;
    }
    if (target.id === 'new-record-type') { state.newType = target.value; refresh(); return true; }
    if (target.id === 'desk-order') {
      Object.assign(state, { deskOrder: target.value, receiptOrder: '', receiptDraft: null, receiptInvoice: '' });
      refresh(); return true;
    }
    if (target.id === 'verification-invoice') { state.verificationId = target.value; state.notice = ''; state.error = ''; refresh(); return true; }
    if (target.id === 'supplier-profile') { state.supplierProfile = target.value; refresh(); return true; }
    if (target.id === 'action-owner') { state.actionOwner = target.value; refresh(); return true; }
    if (target.dataset.actionStatus !== undefined) {
      target.form.elements.note.required = target.value === 'Done' || target.form.dataset.changed === 'true';
      return true;
    }
    if (target.id === 'plan-order') {
      Object.assign(state, { planOrder: target.value, planQuantity: null, planQuote: null, planAlternative: null, scenario: null,
        allocationInput: null, allocation: null }); refresh(); return true;
    }
    return false;
  }

  async function readCommitmentSource(values, method) {
    if (state.commitmentBusy) return;
    state.commitmentSource = { source: values.source, messageDate: values.messageDate };
    state.commitmentProposals = null;
    const quote = values.source.length <= 640 ? values.source.trim() : '';
    if (method !== 'extract') { state.commitmentDraft = { quote }; refresh(); return; }
    state.commitmentDraft = null;
    state.commitmentBusy = true;
    refresh();
    try {
      state.commitmentProposals = await commitments.extract(values.source, values.messageDate);
    } catch (error) {
      state.error = error.message;
      state.commitmentDraft = { quote };
      announce(error.message);
    } finally {
      state.commitmentBusy = false;
      refresh();
    }
  }

  function submit(form, submitter) {
    if (state.busy) return;
    const formData = submitter ? new FormData(form, submitter) : new FormData(form);
    const values = Object.fromEntries(formData);
    const file = data();
    const action = form.dataset.businessForm;
    state.error = ''; state.notice = '';
    switch (action) {
      case 'commitment-source': void readCommitmentSource(values, values.method); break;
      case 'commitment-save':
        state.commitmentDraft = values;
        commit(current => commitments.save(current, { ...state.commitmentSource, ...values }), (_, after) => {
          state.commitmentOpen = after.commitments.at(-1).id;
          state.commitmentDraft = null;
          state.notice = 'Reviewed commitment added.';
        });
        break;
      case 'commitment-update': {
        const { id, revision } = form.dataset;
        state.commitmentOpen = id;
        commit(current => commitments.update(current, id, { ...values, revision: Number(revision) }), () => { state.notice = 'Commitment outcome recorded.'; });
        break;
      }
      case 'approve-quote': {
        const { id, revision } = form.dataset;
        commit(current => firewall.approveQuote(current, id, { ...values, revision: Number(revision) }), () => { state.notice = 'Quote terms approved.'; });
        break;
      }
      case 'verify-invoice': {
        const { id, signature } = form.dataset;
        commit(current => firewall.reviewInvoice(current, id, { ...values, signature }), () => { state.notice = 'Invoice decision recorded.'; });
        break;
      }
      case 'simulate-order': {
        const { id } = form.dataset;
        try {
          state.orderScenario = { id, signature: firewall.evaluate(file, id).signature, result: firewall.simulateOrder(file, id, values.quantity, values.order) };
        } catch (error) { state.error = error.message; state.orderScenario = null; }
        refresh(); break;
      }
      case 'manager-review': {
        const { id, base } = form.dataset;
        commit(current => firewall.managerReview(current, id, { ...values, base }), () => { state.notice = 'Manager sign-off recorded.'; });
        break;
      }
      case 'draft-invoice-policy':
        state.verificationPolicyOpen = true;
        commit(current => firewall.draftPolicy(current, values), () => { state.notice = 'Policy draft saved. A separate reviewer can activate it.'; });
        break;
      case 'publish-invoice-policy': {
        const { id } = form.dataset;
        commit(current => firewall.publishPolicy(current, { ...values, id }), () => { state.notice = 'Invoice policy activated.'; });
        break;
      }
      case 'work-person':
        state.workPerson = String(values.person ?? '').trim().slice(0, 80);
        state.workFilter = 'My assignments';
        if (state.mode === 'work') {
          try { localStorage.setItem(personPreference, state.workPerson); } catch { /* Use the selection for this visit. */ }
        }
        refresh(); break;
      case 'record-delivery': {
        const { orderId, revision } = form.dataset;
        const invoiceId = state.receiptInvoice;
        state.receiptDraft = { ...values, order: orderId };
        commit(current => {
          const order = byId(current, orderId);
          if (order?.type !== 'order' || order.revision !== Number(revision)) throw new Error('The order line changed. Check its details before recording the delivery.');
          const receipt = core.makeRecord('receipt', { ...values, orderId: order.fields.orderId, sku: order.fields.sku }, 'Order desk');
          if (current.records.some(record => (record.identity ?? record.id) === receipt.identity)) throw new Error('This receipt reference is already saved for the supplier and item. Open the saved receipt to review or correct it.');
          return memory.save(current, [receipt]);
        }, () => {
          Object.assign(state, { receiptDraft: null, receiptOrder: '', receiptInvoice: '', notice: 'Goods receipt saved. Invoice and order checks updated.' });
          if (invoiceId && host.route() === 'desk') { state.verificationId = invoiceId; host.navigate('verification'); }
        });
        break;
      }
      case 'paste': if (String(values.text).trim()) state.staged.push(stage({ name: 'Pasted text', text: values.text })); refresh(); break;
      case 'handover-save': {
        const draft = shiftBoard.draftFrom(form);
        const id = crypto.randomUUID();
        state.handoverDraft = draft;
        commit(current => handover.save(current, draft, { id }), () => {
          Object.assign(state, { handoverDraft: null, handoverIssue: '', handoverOpen: id, notice: 'Shift handover saved locally.' });
        });
        break;
      }
      case 'handover-ack': {
        const { id, revision } = form.dataset;
        state.handoverOpen = id;
        commit(current => handover.acknowledge(current, id, { ...values, revision: Number(revision) }), () => {
          state.notice = 'Handover acknowledgment saved.';
        });
        break;
      }
      case 'guide-search':
        Object.assign(state, { guideTopic: values.topic ?? '', guideQuery: values.query ?? '' }); refresh(); break;
      case 'guide-save':
        commit(current => guides.save(current, values), () => {
          Object.assign(state, { guideTopic: values.topic, guideQuery: '', notice: 'Problem guide saved locally.' });
        });
        break;
      case 'stage-edit': {
        applyStagedEdits(form, true); refresh(); break;
      }
      case 'record-search': state.query = values.query; state.typeFilter = values.type; refresh(); break;
      case 'record-edit': {
        const { recordId, recordRevision, recordKind } = form.dataset;
        const existing = byId(file, recordId);
        const kind = existing?.type ?? recordKind;
        const record = core.makeRecord(kind, values, existing?.source || 'Manual entry');
        if (recordId) record.id = recordId;
        commit(current => {
          if (recordId) requireRecordVersion(current, recordId, recordRevision);
          else if (current.records.some(item => (item.identity ?? item.id) === record.identity)) {
            throw new Error('This reference is already saved. Edit that record to save a revision.');
          }
          return memory.save(current, [record], { replace: true });
        }, (before, after) => { state.effect = memory.effect(before, after, [record.id]); state.notice = before.version === after.version ? 'The record was unchanged.' : 'Record saved. Related checks updated.'; state.selected = record.id; state.editing = false; });
        break;
      }
      case 'approve-spec': {
        const { recordId: id, recordRevision } = form.dataset;
        commit(current => {
          requireRecordVersion(current, id, recordRevision);
          return memory.approve(current, id, values.author.trim(), values.note.trim());
        }, (before, after) => { state.effect = memory.effect(before, after, [id]); state.notice = 'Specification approved. Related checks recalculated.'; });
        break;
      }
      case 'decision': {
        const { id, evidence, reviewedAt } = form.dataset;
        commit(current => memory.decide(current, id, evidence, values.status, values.author.trim(), values.note.trim(), reviewedAt), () => { state.openIssue = id; state.issueFilter = values.status === 'Reopened' ? 'Open' : 'Reviewed'; state.notice = 'Review decision saved to business memory.'; });
        break;
      }
      case 'action': {
        const { id, evidence, revision } = form.dataset;
        state.openAction = id;
        commit(current => actions.save(current, id, { ...values, evidence, revision: Number(revision) }), (before, after) => {
          if ((values.status === 'Done' && state.actionFilter === 'Active') || state.actionFilter === 'Overdue') state.actionFilter = 'All';
          if (state.actionOwner && state.actionOwner !== values.assignee.trim()) state.actionOwner = '';
          state.notice = before === after ? 'Action was unchanged.' : 'Action saved locally.';
        });
        break;
      }
      case 'allocation': {
        const order = byId(file, values.order);
        if (order?.type !== 'order') { state.error = 'Select a saved order line.'; refresh(); break; }
        const ids = formData.getAll('quotes');
        const quotes = quotesFor(file, order).filter(record => ids.includes(record.id));
        const lines = file.records.filter(record => record.type === 'order' && core.ref(record.fields.orderId) === core.ref(order.fields.orderId));
        const baseline = core.approvedSpecs(file.records, file.events).get(core.ref(order.fields.sku));
        const limit = Number(values.limit);
        const result = sourcing.solve(order, quotes, baseline, { quantity: values.quantity, start: values.start, limit, allowUnspecifiedSku: lines.length === 1 });
        state.allocationInput = { ids, quantity: values.quantity, start: values.start, limit };
        state.allocation = { result, version: file.version, orderId: order.id, start: values.start };
        refresh(); break;
      }
      case 'allocation-disruption': {
        const output = state.allocation;
        const excluded = output?.result.best?.allocations.find(row => row.supplier === values.supplier);
        const order = byId(file, output?.orderId);
        if (!excluded || !order || output.version !== file.version) { state.error = 'Refresh the allocation before testing this disruption.'; refresh(); break; }
        const { ids, quantity, start, limit } = state.allocationInput;
        const remaining = quotesFor(file, order).filter(quote => ids.includes(quote.id) && core.supplierKey(quote.fields.supplier) !== excluded.supplier);
        const lines = file.records.filter(record => record.type === 'order' && core.ref(record.fields.orderId) === core.ref(order.fields.orderId));
        const baseline = core.approvedSpecs(file.records, file.events).get(core.ref(order.fields.sku));
        const result = sourcing.solve(order, remaining, baseline, { quantity, start, limit, allowUnspecifiedSku: lines.length === 1 });
        state.allocation = { ...output, disruption: { supplier: excluded.supplier, name: excluded.quote.fields.supplier, result } };
        refresh(); break;
      }
      case 'scenario': {
        const order = byId(file, values.order), first = byId(file, values.quote), second = byId(file, values.alternative), quantity = core.integer(values.quantity);
        const allowed = new Set(quotesFor(file, order).map(record => record.id));
        if (!order || !first || !second || first.id === second.id || !quantity || !allowed.has(first.id) || !allowed.has(second.id)) { state.error = 'Choose two different quotes for the selected order and a positive whole quantity.'; refresh(); return; }
        Object.assign(state, { planOrder: order.id, planQuantity: quantity, planQuote: first.id, planAlternative: second.id, planDate: values.start,
          scenario: { result: core.scenario(order, first, second, quantity, values.start), first, second, version: file.version } }); refresh(); break;
      }
    }
  }

  globalThis.RelayBusiness = Object.freeze({ views, render, renderOverview, findRecords, click, onChange, submit, files, fromTool, reviewAutomation,
    connect: adapter => { host = adapter; } });
})();
