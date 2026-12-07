(() => {
  'use strict';

  const memory = globalThis.RelayMemory;
  const intake = globalThis.RelayIntake;
  const key = 'automation-folder';
  const timing = 30000;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('relay-business') : null;
  const state = { file: null, folder: null, enabled: false, permission: 'prompt', busy: false, operation: null, timer: null, error: '', sample: false };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const fmtDate = value => value ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const blank = () => ({ autoSave: false, fingerprints: {}, inbox: [], runs: [], planReviews: [] });
  const config = file => ({ ...blank(), ...file?.automation });
  const badge = (text, style = 'muted') => `<span class="badge ${style}">${escape(text)}</span>`;
  const button = (text, action, { data = '', disabled = false, primary = false } = {}) => `<button type="button" class="button ${primary ? 'button-dark' : 'button-outline'} button-small" data-automation="${action}" ${data} ${disabled ? 'disabled' : ''}>${text}</button>`;
  const fileTypes = '.pdf,.png,.jpg,.jpeg,.webp,.xlsx,.csv,.tsv,.txt';
  let host;
  let started = false;

  function refresh() {
    if (host?.route() === 'automation' && !document.activeElement?.matches('[data-automation-form] input, [data-automation-form] select')) host.refresh();
  }
  function announce(text) { host?.announce(text); }

  function publish(file) {
    state.file = file;
    channel?.postMessage('updated');
    refresh();
  }

  if (channel) channel.onmessage = async () => {
    try { state.file = await memory.load('work'); refresh(); } catch { /* Keep the last usable snapshot. */ }
  };

  async function connect(adapter) {
    host = adapter;
    if (started) return;
    started = true;
    try {
      const [file, saved] = await Promise.all([memory.load('work'), memory.load(key)]);
      state.file = file;
      state.folder = saved.handle ?? null;
      state.enabled = saved.enabled === true;
      if (state.folder) state.permission = await globalThis.RelayAutomationFiles.permission(state.folder);
      refresh();
      if (state.enabled && state.permission === 'granted') schedule(450);
    } catch (error) { state.file ??= memory.blank(); state.error = `Automation could not load its local settings. ${error.message}`; refresh(); }
  }

  function schedule(delay = timing) {
    clearTimeout(state.timer);
    if (state.enabled && state.permission === 'granted' && state.folder) state.timer = setTimeout(() => { void scanFolder(); }, delay);
  }

  async function saveFolder() { await memory.write(key, () => ({ handle: state.folder, enabled: state.enabled })); }

  async function chooseFolder() {
    const selected = await globalThis.RelayAutomationFiles.pickFolder();
    if (!selected) return;
    state.folder = selected;
    state.permission = await globalThis.RelayAutomationFiles.permission(selected);
    state.enabled = state.permission === 'granted';
    await saveFolder();
    refresh();
    if (state.enabled) schedule(100);
  }

  async function toggleWatch() {
    if (state.enabled && state.permission === 'granted') {
      state.enabled = false;
      clearTimeout(state.timer);
      state.operation?.abort();
    } else if (state.folder) {
      state.permission = await globalThis.RelayAutomationFiles.permission(state.folder, true);
      state.enabled = state.permission === 'granted';
    }
    await saveFolder();
    refresh();
    if (state.enabled) schedule(100);
  }

  async function read(file) {
    const inputs = /\.xlsx$/i.test(file.name) ? await intake.workbook(file) : [{ name: file.name, ...(await host.read(file)) }];
    return inputs.map(input => ({ input, analysis: intake.inspect(input) }));
  }

  async function fingerprint(file) {
    if (file.size > 15 * 1024 * 1024) throw new Error('The file exceeds 15 MB. Import a smaller copy.');
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function makeTickets(review) {
    const entries = [];
    review.forEach(document => {
      const analysis = document.analysis;
      const { hash, name, position } = document;
      // Keep structured candidates and reasons. Source documents remain in the chosen folder.
      const input = { name: document.input?.name ?? name, sheet: document.input?.sheet, confidence: document.input?.confidence };
      const base = { input, received: new Date().toISOString(), reasons: document.reasons ?? [], name, status: 'Open' };
      if (!analysis?.candidates?.length) {
        entries.push({ ...base, id: `${hash}:${position}:error`, analysis: { error: analysis?.error ?? 'No record fields could be extracted.' } });
        return;
      }
      analysis.candidates.forEach((candidate, index) => {
        entries.push({ ...base, id: `${hash}:${position}:${index}`, reasons: candidate.automationReasons ?? base.reasons,
          analysis: { ...analysis, candidates: [{ ...candidate, included: true }] } });
      });
    });
    return entries;
  }

  async function run(source, entries, stats, controller) {
    const { signal } = controller;
    const notes = [...(stats.notes ?? [])];
    const batch = new Map();
    const seen = new Set(Object.keys(config(state.file).fingerprints));
    let duplicates = stats.duplicates ?? 0;
    let errors = stats.errors ?? 0;
    for (const { file, hash } of entries) {
      if (signal.aborted) break;
      if (seen.has(hash)) { duplicates += 1; continue; }
      seen.add(hash);
      const name = file.name;
      let documents;
      try { documents = await read(file); }
      catch (error) { errors += 1; documents = [{ input: { name }, analysis: { error: error.message } }]; }
      batch.set(hash, { name, documents: documents.map((document, position) => ({ ...document, hash, name, position })) });
    }
    if (!entries.length && !notes.length && source !== 'Manual scan') return;
    let log;
    const latest = await memory.write('work', current => {
      let auto = config(current);
      const pending = signal.aborted ? [] : [...batch].filter(([hash]) => !auto.fingerprints[hash]);
      let plan = { save: [], review: [], unchanged: 0 };
      let next = current;
      if (pending.length) {
        const inspected = pending.flatMap(([, value]) => value.documents);
        plan = globalThis.RelayAutomationPolicy.route(inspected, current.records, { autoSave: auto.autoSave });
        if (plan.save.length) next = memory.save(current, plan.save);
        auto = config(next);
      }
      const tickets = makeTickets(plan.review);
      if (auto.inbox.filter(item => item.status === 'Open').length + tickets.length > 1200) throw new Error('The automation review inbox is full. Review entries before processing more files.');
      const at = new Date().toISOString();
      auto.fingerprints = { ...auto.fingerprints, ...Object.fromEntries(pending.map(([hash, value]) => [hash, { name: value.name, at }])) };
      log = { id: crypto.randomUUID(), at, source, processed: pending.length, saved: plan.save.length, review: tickets.length, files: pending.map(([, value]) => value.name),
        duplicates: duplicates + (signal.aborted ? 0 : batch.size - pending.length), unchanged: plan.unchanged, errors, notes: notes.slice(0, 8), stopped: signal.aborted };
      return { ...next, automation: { ...auto, inbox: [...auto.inbox, ...tickets], runs: [log, ...auto.runs].slice(0, 80) } };
    });
    publish(latest);
    if (log.processed || notes.length) announce(`Automation finished. ${log.saved} saved, ${log.review} queued for review.`);
  }

  async function locked(work) {
    if (navigator.locks?.request) return navigator.locks.request('relay-offline-automation', { ifAvailable: true }, lock => lock && work());
    return work();
  }

  async function scanFolder(manual = false) {
    if (state.busy || !state.folder || (!manual && !state.enabled)) { schedule(); return; }
    state.error = '';
    if (manual) state.permission = await globalThis.RelayAutomationFiles.permission(state.folder, true);
    if (state.permission !== 'granted') { refresh(); return; }
    const controller = new AbortController();
    state.operation = controller;
    state.busy = true;
    let nextDelay = timing;
    refresh();
    try {
      await locked(async () => {
        state.file = await memory.load('work');
        const result = await globalThis.RelayAutomationFiles.scan(state.folder, { seen: new Set(Object.keys(config(state.file).fingerprints)), signal: controller.signal });
        state.checked = new Date().toISOString();
        if (result.more && result.files.length) nextDelay = 1200;
        const errorKey = item => [item.name, item.message, item.lastModified, item.size].join('|');
        const failures = new Set(result.errors.map(errorKey));
        const currentErrors = manual ? result.errors : result.errors.filter(item => !state.folderErrors?.has(errorKey(item)));
        if (result.more) state.folderErrors = new Set([...(state.folderErrors ?? []), ...failures]);
        else state.folderErrors = failures;
        const notes = currentErrors.map(item => `${item.name}: ${item.message}`);
        if (manual && result.pending) notes.push(`${result.pending} file(s) are still being written or read again for stability.`);
        await run(manual ? 'Manual scan' : 'Folder watch', result.files, { duplicates: result.duplicates, errors: currentErrors.length, notes }, controller);
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        state.error = error.message;
        state.permission = await globalThis.RelayAutomationFiles.permission(state.folder);
      }
    } finally { state.busy = false; state.operation = null; refresh(); schedule(nextDelay); }
  }

  async function processBatch(files) {
    if (!files.length || state.busy) return;
    const controller = new AbortController();
    state.operation = controller;
    state.error = '';
    state.busy = true;
    refresh();
    try {
      const entries = [];
      const notes = [];
      for (const file of files.slice(0, 12)) {
        try { entries.push({ file, hash: await fingerprint(file) }); }
        catch (error) { notes.push(`${file.name}: ${error.message}`); }
      }
      if (files.length > 12) notes.push('Only the first 12 files were processed. Select the remaining files for another batch.');
      await run('File batch', entries, { notes, errors: notes.length }, controller);
    } catch (error) { state.error = error.message; }
    finally { state.busy = false; state.operation = null; refresh(); schedule(); }
  }

  function resolve(file, ids, status) {
    if (!ids.length) return file;
    const auto = config(file);
    const selected = new Set(ids);
    for (const id of selected) if (!auto.inbox.some(item => item.id === id && item.status === 'Open')) throw new Error('An automation item was already resolved. Reopen the inbox before continuing.');
    const at = new Date().toISOString();
    return { ...file, automation: { ...auto, inbox: auto.inbox.map(item => selected.has(item.id) ? { id: item.id, name: item.name, received: item.received, status, resolved: at } : item) } };
  }

  async function update(apply) {
    try { publish(await memory.write('work', apply)); }
    catch (error) { state.error = error.message; refresh(); }
  }

  function recommendations(file) { return globalThis.RelayAutomationPlans.build(file); }
  function planSignature(plan) { return JSON.stringify(plan); }
  function planReview(plan, reviews) { return reviews.find(item => item.id === plan.id && item.signature === planSignature(plan)); }

  function render() {
    if (!state.file) return '<p role="status">Loading local automation settings…</p>';
    const file = state.file;
    const auto = config(file);
    const inbox = auto.inbox.filter(item => item.status === 'Open');
    const plans = recommendations(state.sample ? memory.example() : file);
    const active = state.folder && state.enabled && state.permission === 'granted';
    const watch = active ? 'Watching' : state.enabled && state.folder ? 'Permission needed' : state.folder ? 'Paused' : 'No folder selected';
    return `<div class="business-view automation-view" aria-busy="${state.busy}">
      <div class="business-head"><div><h1>Automation</h1><p>Collect records, rerun checks, and prepare decisions for review.</p></div><div class="page-actions"><a class="button button-outline button-small" href="#impact">Open Business impact</a></div></div>
      ${state.error ? `<p class="business-notice warn" role="status">${escape(state.error)}</p>` : ''}
      ${state.busy ? '<p class="business-notice" role="status">Processing local files…</p>' : ''}
      <div class="stats business-stats"><div class="stat"><div><strong>${inbox.length}</strong><span>Imports awaiting review</span></div></div><div class="stat"><div><strong>${plans.counts.issues}</strong><span>Open follow-ups${state.sample ? ' in example' : ''}</span></div></div><div class="stat"><div><strong>${plans.counts.supplier + plans.counts.offcut}</strong><span>Proposed plans${state.sample ? ' in example' : ''}</span></div></div></div>
      <div class="business-columns"><section class="panel business-panel"><div class="panel-heading"><h2>Intake folder</h2>${badge(watch, active ? 'green' : 'muted')}</div><div class="business-body auto-controls"><strong>${escape(state.folder?.name || 'Connect a folder for incoming files')}</strong><p>Relay reads the selected folder while this tab is open. Existing supported files are included.</p><div class="page-actions">${button(state.folder ? 'Change folder' : 'Choose folder', 'folder', { disabled: state.busy || !globalThis.RelayAutomationFiles.supported, primary: !state.folder })}${state.folder ? button(active ? 'Pause watch' : 'Resume watch', 'watch') + button('Scan now', 'scan', { disabled: state.busy }) : ''}</div><small>${state.checked ? `Last checked ${escape(fmtDate(state.checked))}` : 'Checks approximately every 30 seconds when watching.'}</small>${globalThis.RelayAutomationFiles.supported ? '' : '<p>Folder watching is available in supported desktop browsers including Chrome and Edge. File batches work here.</p>'}</div></section>
      <section class="panel business-panel"><div class="panel-heading"><h2>Import policy</h2></div><div class="business-body auto-controls"><label class="auto-toggle"><input type="checkbox" id="automation-auto-save" ${auto.autoSave ? 'checked' : ''}> Save clear new routine records automatically</label><p>Financial documents, specifications, revisions, and uncertain records go to review. Relay prepares actions for you to approve.</p><label class="button button-outline button-small upload">Process a file batch<input type="file" id="automation-files" multiple accept="${fileTypes}" aria-label="Process a file batch" ${state.busy ? 'disabled' : ''}></label></div></section></div>
      <section class="panel business-panel"><div class="panel-heading"><h2>Intake review queue</h2>${badge(`${inbox.length} open`, inbox.length ? 'amber' : 'muted')}</div><div class="business-body">${inbox.length ? `<div class="auto-list">${inbox.slice(0, 25).map(item => ticketCard(item)).join('')}</div>${inbox.length > 25 ? '<p class="muted-copy">The first 25 open entries are shown. More appear as you review them.</p>' : ''}` : '<p class="empty-copy">New items that need your attention will appear here.</p>'}</div></section>
      <section class="panel business-panel"><div class="panel-heading"><h2>Proposed actions</h2>${button(state.sample ? 'Show working records' : 'Try an example', 'sample')}</div><div class="business-body auto-proposals">${state.sample ? '<p class="business-notice">Example records are shown here for demonstration.</p>' : ''}
      ${plans.issues.length ? `<div><h3>Follow-ups from open findings</h3><ul class="plain-list">${plans.issues.slice(0, 6).map(item => `<li><strong>${escape(item.title)}</strong> ${badge(item.priority || item.certainty)}<br>${escape(item.action)}</li>`).join('')}</ul>${state.sample ? '' : '<a class="business-link" href="#impact">Review findings in Business impact</a>'}</div>` : ''}
      ${plans.recommendations.length ? `<div class="auto-list">${plans.recommendations.map(plan => planCard(plan, planReview(plan, auto.planReviews))).join('')}</div>` : '<p class="empty-copy">Add orders, quotes, specifications, and stock. Relay will prepare plans when enough evidence is available.</p>'}
      ${!state.sample && auto.planReviews.length ? `<details class="record-revisions"><summary>Plan decision history</summary><ul class="plain-list">${auto.planReviews.slice(0, 12).map(review => `<li><strong>${escape(review.title)}</strong> · ${escape(review.status)} by ${escape(review.author)} · ${escape(fmtDate(review.at))}<br>${escape(review.note)}</li>`).join('')}</ul></details>` : ''}</div></section>
      <section class="panel business-panel"><div class="panel-heading"><h2>Recent runs</h2></div><div class="business-body">${auto.runs.length ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Source</th><th>Saved</th><th>Review</th><th>Already known</th><th>Errors</th></tr></thead><tbody>${auto.runs.slice(0, 12).map(runRow).join('')}</tbody></table></div>` : '<p class="empty-copy">No runs recorded yet.</p>'}</div></section></div>`;
  }

  function runRow(log) {
    const details = [...(log.files ?? []), ...(log.notes ?? [])];
    return `<tr><td>${escape(fmtDate(log.at))}</td><td>${escape(log.source)}${log.stopped ? ' · stopped' : ''}${details.length ? `<details><summary>Files and notes</summary><ul class="plain-list">${details.map(note => `<li>${escape(note)}</li>`).join('')}</ul></details>` : ''}</td><td>${log.saved}</td><td>${log.review}</td><td>${log.duplicates + log.unchanged}</td><td>${log.errors}</td></tr>`;
  }

  function ticketCard(item) {
    const example = item.analysis.candidates?.[0]?.record;
    const reference = example?.label ?? (example?.type ? globalThis.RelayImpact.types[example.type].name : 'Unreadable input');
    const data = `data-id="${escape(item.id)}"`;
    return `<article class="auto-queue-row"><div><h3>${escape(reference)}</h3><p>${escape([item.input.name, item.input.sheet].filter(Boolean).join(' · '))}</p><p>${escape(item.analysis.error || item.reasons.join(' '))}</p></div><div class="page-actions">${example ? button('Review import', 'review', { data }) : '<a class="button button-outline button-small" href="#intake">Open import</a>'}${button('Dismiss', 'dismiss', { data })}</div></article>`;
  }

  function planCard(plan, review) {
    const note = review ? `<p class="review-record"><strong>${escape(review.status)} by ${escape(review.author)}</strong><br>${escape(review.note)}</p>` : '';
    const allocation = plan.allocation?.rows?.length ? `<div class="table-wrap"><table><thead><tr>${plan.allocation.columns.map(column => `<th scope="col">${escape(column)}</th>`).join('')}</tr></thead><tbody>${plan.allocation.rows.map(row => `<tr>${row.map(cell => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${plan.allocation.totalRows > plan.allocation.rows.length ? '<p class="muted-copy">Open Scenario planning to view the full allocation.</p>' : ''}` : '';
    return `<details class="issue auto-plan" ${state.openPlan === plan.id ? 'open' : ''}><summary><span><strong>${escape(plan.title)}</strong><small>${escape(plan.summary)}</small></span>${badge(review?.status ?? 'Review required', review?.status === 'Approved' ? 'green' : 'muted')}<span class="issue-caret" aria-hidden="true">›</span></summary><div class="issue-detail"><ul class="plain-list">${plan.reasons.map(reason => `<li>${escape(reason)}</li>`).join('')}</ul>${allocation}${note}
      ${state.sample || review ? '' : `<form class="business-form decision-form" data-automation-form="plan-review" data-id="${escape(plan.id)}" data-evidence="${escape(planSignature(plan))}"><label>Decision<select name="status"><option>Approved</option><option>Declined</option></select></label><label>Reviewer<input name="author" maxlength="80" required></label><label>Decision note<input name="note" maxlength="400" required></label><button class="button button-dark button-small">Record decision</button></form>`}</div></details>`;
  }

  async function click(element) {
    const action = element.dataset.automation;
    state.error = '';
    try {
      switch (action) {
        case 'folder': await chooseFolder(); break;
        case 'watch': await toggleWatch(); break;
        case 'scan': await scanFolder(true); break;
        case 'sample': state.sample = !state.sample; refresh(); break;
        case 'review': {
          const item = config(state.file).inbox.find(item => item.id === element.dataset.id && item.status === 'Open');
          if (item) host.review(item);
          break;
        }
        case 'dismiss': await update(file => resolve(file, [element.dataset.id], 'Dismissed')); break;
      }
    } catch (error) { state.error = error.message; refresh(); }
  }

  function change(target) {
    if (target.id === 'automation-files') { void processBatch(Array.from(target.files)); return true; }
    if (target.id === 'automation-auto-save') {
      const setting = target.checked;
      void update(file => ({ ...file, automation: { ...config(file), autoSave: setting } }));
      return true;
    }
    return false;
  }

  async function submit(form) {
    const values = Object.fromEntries(new FormData(form));
    if (!values.author?.trim() || !values.note?.trim() || !['Approved', 'Declined'].includes(values.status)) return;
    const id = form.dataset.id;
    const signature = form.dataset.evidence;
    state.openPlan = id;
    await update(file => {
      const auto = config(file);
      const current = recommendations(file).recommendations.find(item => item.id === id);
      if (!current || planSignature(current) !== signature) throw new Error('The proposal changed. Review the latest plan before recording a decision.');
      if (planReview(current, auto.planReviews)) throw new Error('A reviewer already recorded a decision for this proposal.');
      const decision = { id, title: current.title, signature, status: values.status, author: values.author.trim(), note: values.note.trim(), at: new Date().toISOString() };
      return { ...file, automation: { ...auto, planReviews: [decision, ...auto.planReviews] } };
    });
  }

  globalThis.RelayAutomation = Object.freeze({ connect, render, click, change, submit, resolve });
})();
