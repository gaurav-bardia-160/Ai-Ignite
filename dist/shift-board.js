(() => {
  'use strict';
  const dateTime = value => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const metadata = item => [item.priority, item.assignee, item.due && `${item.dueSuggested ? 'Suggested due' : 'Due'} ${item.due}`].filter(Boolean).join(' · ');

  function render(file, ui, state) {
    const { esc, badge, button, headline } = ui;
    const { briefs, suggestions } = globalThis.RelayHandover.build(file);
    const draft = state.handoverDraft ?? {};
    const selected = new Set(draft.issueIds ?? (state.handoverIssue ? [state.handoverIssue] : []));
    const scope = state.handoverOrder && file.records.find(record => record.id === state.handoverOrder);
    const relevant = scope ? suggestions.filter(item => item.recordIds.includes(scope.id) || selected.has(item.id)) : suggestions;
    const pending = briefs.filter(brief => !brief.acknowledged).length;
    return `${headline('Shift handover', 'Leave the next shift a brief with the open work, supporting records, and next steps.')}
      <div class="business-columns shift-columns"><section class="panel business-panel"><div class="panel-heading"><h2>New handover</h2></div><div class="business-body">
        <form class="business-form edit-form" data-business-form="handover-save">
          <label>Handover title<input name="title" maxlength="120" value="${esc(draft.title)}" placeholder="Evening dispatch follow-up" required></label>
          <div class="record-fields"><label>Prepared by<input name="author" maxlength="80" value="${esc(draft.author)}" required></label><label>Incoming shift or employee<input name="recipient" maxlength="80" value="${esc(draft.recipient)}"></label></div>
          <label>Shift notes<textarea name="notes" maxlength="2000" placeholder="What changed, what is blocked, and what should happen next?">${esc(draft.notes)}</textarea></label>
          ${scope ? `<div class="shift-scope">${badge([scope.label, scope.fields.sku].filter(Boolean).join(' · '), 'blue')}${button('Show all open work', 'handover-all')}</div>` : ''}
          ${relevant.length ? `<details class="record-revisions shift-select" ${selected.size || scope ? 'open' : ''}><summary>Link open work (${relevant.length})</summary>
            <p class="muted-copy">Choose up to 12 findings. Each keeps its next step and source records.</p>
            <div class="shift-options">${relevant.map(item => `<label><input type="checkbox" name="issueId" value="${esc(item.id)}" data-issue-evidence="${esc(item.evidence)}" ${selected.has(item.id) ? 'checked' : ''}><span><strong>${esc(item.title)}</strong><small>${esc(metadata(item))}</small></span></label>`).join('')}</div></details>` : '<p class="muted-copy">There is no open work to link in this view. You can still leave shift notes.</p>'}
          <button class="button button-dark button-small">Save handover</button>
        </form>
      </div></section>
      <section class="panel business-panel"><div class="panel-heading"><h2>Saved handovers</h2>${pending ? badge(`${pending} awaiting acknowledgment`, 'amber') : ''}</div><div class="business-body">
        ${briefs.length ? `<div class="issue-list">${briefs.map(brief => card(file, ui, state, brief)).join('')}</div>` : '<p class="muted-copy">Saved briefs and acknowledgments will appear here.</p>'}
      </div></section></div>`;
  }

  function card(file, { esc, badge, button, recordLink }, state, brief) {
    const opened = state.handoverOpen === brief.id || !state.handoverOpen && !brief.acknowledged;
    const receipt = brief.acknowledged;
    const changed = brief.items.filter(item => item.state === 'Changed').length;
    return `<details class="issue" data-handover="${esc(brief.id)}" ${opened ? 'open' : ''}><summary><span><strong>${esc(brief.title)}</strong><small>${esc([brief.recipient, dateTime(brief.at), changed && `${changed} changed since handover`].filter(Boolean).join(' · '))}</small></span>${receipt ? badge('Acknowledged', 'green') : badge('Awaiting acknowledgment', 'amber')}<span class="issue-caret" aria-hidden="true">›</span></summary><div class="issue-detail">
      <p>Prepared by <strong>${esc(brief.author)}</strong></p>${brief.notes ? `<p class="shift-notes">${esc(brief.notes)}</p>` : ''}
      ${brief.items.length ? `<h3>Linked work</h3><ul class="plain-list shift-items">${brief.items.map(item => {
        const links = item.recordIds.map(id => file.records.find(record => record.id === id)).filter(Boolean).map(record => recordLink(record.id, record.label || record.id));
        const tone = { Changed: 'amber', Cleared: 'green', Completed: 'green', Reviewed: 'blue' }[item.state] ?? 'muted';
        return `<li><strong>${esc(item.title)}</strong> ${badge(item.state, tone)}
          <p class="muted-copy">${esc(metadata(item))}</p>
          <p>${esc(item.action)}</p>
          <div class="linked-records">${links.join('')}</div>
          ${item.state === 'Cleared' ? '' : button('Open action', 'open-action', `data-issue-id="${esc(item.id)}"`)}</li>`;
      }).join('')}</ul>` : ''}
      <div class="shift-scope">${button('Export handover', 'handover-export', `data-brief-id="${esc(brief.id)}"`)}</div>
      ${receipt ? `<div class="review-record"><strong>Acknowledged by ${esc(receipt.author)}</strong> · ${esc(dateTime(receipt.at))}${receipt.note ? `<p class="shift-notes">${esc(receipt.note)}</p>` : ''}</div>`
        : `<form class="business-form edit-form action-form" data-business-form="handover-ack" data-id="${esc(brief.id)}" data-revision="${brief.revision}">
          <div class="record-fields"><label>Received by<input name="author" maxlength="80" required></label><label>Acknowledgment note<input name="note" maxlength="500"></label></div>
          <button class="button button-outline button-small">Acknowledge receipt</button></form>`}</div></details>`;
  }

  function draftFrom(form) {
    const inputs = new FormData(form);
    const issueIds = inputs.getAll('issueId');
    const issueEvidence = Object.fromEntries([...form.querySelectorAll('input[name="issueId"]:checked')].map(input => [input.value, input.dataset.issueEvidence]));
    const { title, author, recipient, notes } = Object.fromEntries(inputs);
    return { title, author, recipient, notes, issueIds, issueEvidence };
  }

  function exportRows(brief, file) {
    const heading = ['Title', 'Prepared by', 'Incoming shift', 'Saved at', 'Shift notes', 'Finding', 'Latest state', 'Priority at handover', 'Assignee at handover', 'Due at handover', 'Next step at handover', 'Linked records', 'Acknowledged by', 'Acknowledged at', 'Acknowledgment note'];
    const start = [brief.title, brief.author, brief.recipient, brief.at, brief.notes];
    const end = [brief.acknowledged?.author ?? '', brief.acknowledged?.at ?? '', brief.acknowledged?.note ?? ''];
    const rows = brief.items.map(item => [...start, item.title, item.state, item.priority, item.assignee, item.due, item.action,
      item.recordIds.map(id => file.records.find(record => record.id === id)?.label || id).join(' | '), ...end]);
    return [heading, ...(rows.length ? rows : [[...start, ...Array(7).fill(''), ...end]])];
  }

  globalThis.RelayShiftBoard = Object.freeze({ render, draftFrom, exportRows });
})();
