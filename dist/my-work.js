(() => {
  'use strict';

  const actions = globalThis.RelayActions;
  const core = globalThis.RelayImpact;
  const displayName = name => String(name ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ');
  const nameKey = name => displayName(name).toLowerCase();

  function deadline(row, today) {
    const due = row.task?.due;
    if (!due) return { date: '', group: 'Unscheduled', label: row.suggestedDue ? `Suggested due ${row.suggestedDue}` : 'No due date' };
    const day = core.date(due);
    if (day === null) return { date: '', group: 'Unscheduled', label: 'Check due date' };
    if (day < today) return { date: due, group: 'Overdue', label: `Overdue since ${due}` };
    if (day === today) return { date: due, group: 'Today', label: 'Due today' };
    return { date: due, group: 'Upcoming', label: `Due ${due}` };
  }

  function build(file, { person = '', date = actions.today(), assessment } = {}) {
    const today = core.date(date) ?? core.date(actions.today());
    const rows = actions.build(file, { date, assessment });
    const names = new Map();
    const remember = name => {
      const key = nameKey(name);
      if (key && !names.has(key)) names.set(key, displayName(name));
      return key;
    };
    const chosen = nameKey(person);
    const assigned = [], available = [], incoming = [], unaddressed = [];
    for (const row of rows) {
      const owner = remember(row.task?.assignee);
      if (row.done || (owner && owner !== chosen) || (!owner && row.cleared)) continue;
      const due = deadline(row, today);
      const entry = { row, due };
      if (owner) assigned.push(entry);
      else available.push(entry);
    }
    for (const brief of [...(file.handovers ?? [])].reverse()) {
      const recipient = remember(brief.recipient);
      if (brief.acknowledged) continue;
      if (!recipient) unaddressed.push(brief);
      else if (recipient === chosen) incoming.push(brief);
    }
    const rank = { Overdue: 0, Today: 1, Upcoming: 2, Unscheduled: 2 };
    const sort = (a, b) => rank[a.due.group] - rank[b.due.group] || a.row.level - b.row.level ||
      (a.due.date || '9999').localeCompare(b.due.date || '9999') || a.row.issue.title.localeCompare(b.row.issue.title) || a.row.id.localeCompare(b.row.id);
    remember(person);
    return { people: [...names.values()].sort((a, b) => a.localeCompare(b)), person: names.get(chosen) ?? '',
      assigned: assigned.sort(sort), available: available.sort(sort), incoming, unaddressed };
  }

  function actionCard({ row, due }, ui, records) {
    const { esc, badge, button, recordLink } = ui;
    const markers = [];
    if (row.changed) markers.push(badge('Evidence changed', 'amber'));
    if (row.cleared) markers.push(badge('Finding cleared', 'green'));
    markers.push(badge(row.priority, row.level === 0 ? 'amber' : 'muted'));
    const status = row.done ? 'Done' : row.changed && row.task?.status === 'Done' ? 'Review again' : row.task?.status || 'To do';
    const links = [...new Set([...row.orderIds, ...row.issue.ids])].map(id => records.get(id)).filter(Boolean);
    return `<details class="issue" data-work-action="${esc(row.id)}">
      <summary><span><strong>${esc(row.issue.title)}</strong><small>${esc([due.label, status].join(' · '))}</small></span>
      <span>${markers.join(' ')}</span><span class="issue-caret" aria-hidden="true">›</span></summary>
      <div class="issue-detail"><p><strong>${esc(row.cleared ? 'Last recorded evidence' : row.issue.certainty)}</strong></p>
      <ul class="plain-list">${row.issue.evidence.map(line => `<li>${esc(line)}</li>`).join('')}</ul>
      ${links.length ? `<div class="linked-records">${links.map(record => recordLink(record.id, record.label || record.id)).join('')}</div>` : ''}
      <p>${esc(row.cleared ? 'Review the cleared finding and update the action status.' : row.issue.action)}</p>
      ${button('Open action', 'open-action', `data-issue-id="${esc(row.id)}"`)}</div></details>`;
  }

  function handoverCard(brief, { esc, button }) {
    const count = brief.items?.length ?? 0;
    const changedAt = Date.parse(brief.at);
    const at = Number.isFinite(changedAt) ? new Date(changedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    return `<article class="auto-queue-row"><div><h3>${esc(brief.title)}</h3>
      <p>${esc([`From ${brief.author}`, at, count ? `${count} linked action${count === 1 ? '' : 's'}` : 'Shift notes'].filter(Boolean).join(' · '))}</p></div>
      ${button('Open handover', 'open-brief', `data-brief-id="${esc(brief.id)}"`)}</article>`;
  }

  function render(file, ui, state = {}) {
    const { headline, option, esc } = ui;
    const work = build(file, { person: state.workPerson });
    const pickup = state.workFilter === 'Available work';
    const list = pickup ? work.available : work.assigned;
    const briefs = pickup ? work.unaddressed : work.incoming;
    const records = new Map(file.records.map(record => [record.id, record]));
    const canShow = work.person || pickup;
    return `${headline('My work', 'See assigned actions, deadlines, and handovers for an employee or shift.')}
      <section class="panel business-panel"><div class="business-body">
      <form class="business-form edit-form" data-business-form="work-person"><div class="business-field"><label for="work-person">Employee or shift</label>
      <select id="work-person" name="person">${option('', 'Choose an employee or shift', !work.person)}${work.people.map(name => option(name, name, name === work.person)).join('')}</select></div>
      <button class="button button-dark button-small">View work</button></form></div></section>
      <div class="issue-toolbar"><div class="filters" role="group" aria-label="Worklist view">
      ${['My assignments', 'Available work'].map((label, index) => {
        const current = pickup === Boolean(index);
        return `<button type="button" class="filter ${current ? 'active' : ''}" aria-pressed="${current}" data-business="work-filter" data-value="${label}">${label}</button>`;
      }).join('')}</div></div>
      ${canShow ? `<div class="business-columns shift-columns">
      <section class="panel business-panel"><div class="panel-heading"><h2>${pickup ? 'Unassigned actions' : `Assigned to ${esc(work.person)}`}</h2><span>${list.length}</span></div><div class="business-body">
      ${list.length ? `<div class="issue-list">${list.map(item => actionCard(item, ui, records)).join('')}</div>` : '<p class="muted-copy">No open actions in this view.</p>'}</div></section>
      <section class="panel business-panel"><div class="panel-heading"><h2>${pickup ? 'Handovers without a recipient' : 'Handovers to acknowledge'}</h2><span>${briefs.length}</span></div><div class="business-body">
      ${briefs.length ? `<div class="auto-list">${briefs.map(brief => handoverCard(brief, ui)).join('')}</div>` : '<p class="muted-copy">No handovers awaiting receipt in this view.</p>'}</div></section></div>`
      : `<div class="business-empty"><h2>${work.people.length ? 'Choose an employee or shift' : 'Work is ready to assign'}</h2><p>${work.people.length ? 'Select a name above or open Available work to find unassigned actions.' : 'Assign an action or address a handover to a colleague to create their worklist.'}</p><a class="button button-outline button-small" href="#actions">Open action queue</a></div>`}`;
  }

  globalThis.RelayMyWork = Object.freeze({ build, render });
})();
