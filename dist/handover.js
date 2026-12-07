(() => {
  'use strict';

  const core = globalThis.RelayImpact;
  const actions = globalThis.RelayActions;
  const maxItems = 12;
  const text = value => String(value ?? '').trim();

  function evidence(issue, row) {
    return JSON.stringify([issue.signature, issue.decision?.at ?? '', row?.task?.revision ?? 0]);
  }

  function snapshot(row) {
    const { issue, task } = row;
    return {
      id: issue.id, title: issue.title, action: issue.action, priority: row.priority, certainty: issue.certainty,
      recordIds: [...new Set([...issue.ids, ...row.orderIds])],
      assignee: task?.assignee ?? '', due: task ? task.due : row.suggestedDue,
      dueSuggested: !task && Boolean(row.suggestedDue),
      exposure: issue.exposure ? { ...issue.exposure } : null,
      sourceEvidence: issue.signature, evidence: evidence(issue, row)
    };
  }

  function context(file, options) {
    const assessment = options.assessment ?? core.assess(file.records, file.events, file.decisions, file.reviewHistory);
    const rows = actions.build(file, { assessment, date: options.date });
    const live = new Map(assessment.issues.map(issue => [issue.id, issue]));
    return { live, rows };
  }

  function currentState(item, issue, row) {
    if (!issue) return 'Cleared';
    if (item.sourceEvidence !== issue.signature) return 'Changed';
    if (row?.done) return 'Completed';
    if (issue.decision) return 'Reviewed';
    return item.evidence !== evidence(issue, row) ? 'Changed' : 'Open';
  }

  function build(file, options = {}) {
    const { live, rows } = context(file, options);
    const byId = new Map(rows.map(row => [row.id, row]));
    const suggestions = rows.filter(row => !row.cleared && !row.done).map(snapshot);
    const briefs = (file.handovers ?? []).slice().reverse().map(brief => ({
      ...brief,
      items: brief.items.map(item => ({ ...item, state: currentState(item, live.get(item.id), byId.get(item.id)) }))
    }));
    return { briefs, suggestions };
  }

  function save(file, input, options = {}) {
    const title = text(input.title);
    const author = text(input.author);
    const recipient = text(input.recipient);
    const notes = text(input.notes);
    if (!title || title.length > 120 || !author || author.length > 80 || recipient.length > 80 || notes.length > 2000) {
      throw new Error('Enter a handover title and your name, and check the field lengths.');
    }
    const ids = Array.isArray(input.issueIds) ? [...new Set(input.issueIds)] : [];
    if (ids.length > maxItems) throw new Error(`Include up to ${maxItems} follow-up actions in a handover.`);
    if (!notes && !ids.length) throw new Error('Add a handover note or include a follow-up action.');

    const items = [];
    if (ids.length) {
      // Always read the current action queue inside the save transaction.
      const { rows } = context(file, { date: options.date });
      const candidates = new Map(rows.filter(row => !row.cleared && !row.done).map(row => [row.id, row]));
      for (const id of ids) {
        const row = candidates.get(id);
        if (!row || (input.issueEvidence && input.issueEvidence[id] !== evidence(row.issue, row))) {
          throw new Error('A selected action changed. Review the current action and create the handover again.');
        }
        items.push(snapshot(row));
      }
    }
    const id = options.id ?? globalThis.crypto.randomUUID();
    const handovers = file.handovers ?? [];
    if (handovers.some(item => item.id === id)) throw new Error('This handover is already saved.');
    const brief = { id, title, author, recipient, notes, at: options.timestamp ?? new Date().toISOString(),
      items, acknowledged: null, revision: 1 };
    return { ...file, handovers: [...handovers, brief] };
  }

  function acknowledge(file, id, input, options = {}) {
    const handovers = file.handovers ?? [];
    const current = handovers.find(item => item.id === id);
    if (!current || current.revision !== input.revision) throw new Error('This handover changed. Open the latest copy before confirming receipt.');
    if (current.acknowledged) throw new Error('Receipt has already been confirmed for this handover.');

    const author = text(input.author);
    const note = text(input.note);
    if (!author || author.length > 80 || note.length > 500) throw new Error('Enter the name of the person confirming receipt and check the note length.');
    const updated = { ...current, revision: current.revision + 1, acknowledged: {
      author, note, at: options.timestamp ?? new Date().toISOString()
    }};
    return { ...file, handovers: handovers.map(item => item.id === id ? updated : item) };
  }

  globalThis.RelayHandover = Object.freeze({ build, save, acknowledge, maxItems });
})();
