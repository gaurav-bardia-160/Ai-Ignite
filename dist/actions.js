(() => {
  'use strict';
  const core = globalThis.RelayImpact;
  const statuses = Object.freeze(['To do', 'In progress', 'Waiting', 'Done']);
  const paymentIssues = new Set(['paid-excess', 'payment-currency', 'pending-excess']);
  const day = 864e5;
  const iso = value => new Date(value).toISOString().slice(0, 10);
  function today() {
    const now = new Date();
    return iso(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  }
  const assessmentOf = file => core.assess(file.records, file.events, file.decisions, file.reviewHistory);

  function linkedOrders(records, links) {
    const byId = new Map(records.map(record => [record.id, record]));
    const index = new Map();
    const payments = [];
    function add(id, order) {
      const orders = index.get(id) ?? new Set();
      orders.add(order);
      index.set(id, orders);
    }
    for (const order of records.filter(record => record.type === 'order')) add(order.id, order);
    for (const { a, b, confidence } of links) {
      if (confidence !== 'Matched') continue;
      const first = byId.get(a), second = byId.get(b);
      if (first?.type === 'order') add(b, first);
      if (second?.type === 'order') add(a, second);
      if (first?.type === 'payment' && second?.type === 'invoice') payments.push([a, b]);
      if (second?.type === 'payment' && first?.type === 'invoice') payments.push([b, a]);
    }
    for (const [payment, invoice] of payments) {
      for (const order of index.get(invoice) ?? []) add(payment, order);
    }
    return ids => [...new Set(ids.flatMap(id => [...(index.get(id) ?? [])]))];
  }

  function priority(issue, orders, date) {
    const deadlines = orders.filter(globalThis.RelaySourcing.active).map(order => core.date(order.fields.due)).filter(value => value !== null);
    const due = deadlines.length ? Math.min(...deadlines) : null;
    if (paymentIssues.has(issue.kind)) return { level: 0, priority: 'Urgent', reason: 'Review payment reconciliation before releasing funds.', suggestedDue: iso(date) };
    const suggestedDue = due === null ? '' : iso(due);
    if (due !== null && due <= date + 3 * day) return { level: 1, priority: 'High', reason: due < date ? 'A linked order is overdue.' : `A linked order is due ${suggestedDue}.`, suggestedDue };
    if (issue.recurrence > 0) return { level: 1, priority: 'High', reason: `${issue.recurrence} prior confirmed occurrence(s) of this pattern.`, suggestedDue };
    if (issue.certainty === 'Documented') return { level: 1, priority: 'High', reason: 'The saved records contain a documented discrepancy.', suggestedDue };
    return { level: 2, priority: 'Routine', reason: issue.certainty === 'Projected' ? 'Confirm the assumptions before acting on this projection.' : 'Verify the relationship against the source records.', suggestedDue };
  }

  function build(file, options = {}) {
    const { issues, links } = options.assessment ?? assessmentOf(file);
    const start = core.date(options.date) ?? core.date(today());
    const ordersFor = linkedOrders(file.records, links);
    const tracked = file.actions ?? {};
    const live = new Map(issues.map(issue => [issue.id, issue]));
    const ids = new Set([...issues.filter(issue => !issue.decision || issue.id === options.includeId).map(issue => issue.id), ...Object.keys(tracked)]);
    const items = [];
    for (const id of ids) {
      const task = tracked[id];
      const source = live.get(id);
      const issue = source ?? task?.issue;
      if (!issue) continue;
      const orders = source ? ordersFor(issue.ids) : [];
      const orderIds = source ? orders.map(order => order.id) : task.orderIds;
      const changed = Boolean(task && source && task.evidence !== source.signature);
      const done = task?.status === 'Done' && !changed;
      const deadline = core.date(task?.due);
      const overdue = !done && deadline !== null && deadline < start;
      items.push({ id, issue, task, orderIds, changed, done, overdue, cleared: !source, evidence: source?.signature ?? '',
        ...priority(issue, orders, start) });
    }
    return items.sort((a, b) => Number(a.done) - Number(b.done) || Number(b.overdue) - Number(a.overdue) ||
      a.level - b.level || (a.task?.due || a.suggestedDue || '9999').localeCompare(b.task?.due || b.suggestedDue || '9999') ||
      a.issue.title.localeCompare(b.issue.title) || a.id.localeCompare(b.id));
  }

  function save(file, id, values, { date = today(), timestamp = new Date().toISOString() } = {}) {
    const row = build(file, { includeId: id, date }).find(item => item.id === id);
    const previous = row?.task;
    if (!row || values.evidence !== row.evidence || values.revision !== (previous?.revision ?? 0)) {
      throw new Error('The finding or action changed. Review the latest evidence before saving.');
    }
    const status = values.status;
    const assignee = String(values.assignee ?? '').trim();
    const due = String(values.due ?? '').trim();
    const note = String(values.note ?? '').trim();
    if (!statuses.includes(status) || assignee.length > 80 || note.length > 500 || (due && (!/^\d{4}-\d\d-\d\d$/.test(due) || core.date(due) === null))) {
      throw new Error('Enter a valid action status, due date, assignee and note.');
    }
    if ((status === 'Done' || row.changed) && !note) throw new Error('Record a note before closing this action or acknowledging changed evidence.');
    if (previous && !note && status === previous.status && assignee === previous.assignee && due === previous.due && row.evidence === previous.evidence) return file;
    const change = { status, assignee, due, note, at: timestamp };
    const task = { ...change, revision: (previous?.revision ?? 0) + 1, evidence: row.evidence, orderIds: row.orderIds,
      issue: { ...row.issue, decision: null }, history: [...(previous?.history ?? []), change] };
    return { ...file, actions: { ...file.actions, [id]: task } };
  }

  globalThis.RelayActions = Object.freeze({ build, save, statuses, today });
})();
