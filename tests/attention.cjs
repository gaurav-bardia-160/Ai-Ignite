'use strict';

const assert = require('node:assert/strict');
for (const name of ['engine', 'impact', 'memory', 'sourcing', 'firewall', 'actions', 'handover', 'commitments', 'suppliers', 'attention']) {
  require(`../dist/${name}.js`);
}
const { RelayImpact: core, RelayMemory: memory, RelayActions: actions, RelayFirewall: firewall, RelayAttention: attention, RelayCommitments: commitments } = globalThis;
const date = actions.today();
const source = memory.example({ team: true });
const invoice = source.records.find(record => record.label === 'IND-831');
const original = attention.build(source, { date }).rows;
assert.equal(original[0].status, 'Payment review');
assert.equal(original[0].route, 'open-verification');
assert.equal(original[0].exposure.cents, 1215400);
assert(original.some(row => row.title === 'Invoice awaiting a goods receipt' && row.detail.includes('RNG-18')));
assert(original.some(row => row.status === 'Past due · acceptance unrecorded' && row.context.includes('RNG-18')));
assert(original.some(row => row.route === 'open-brief' && row.context === 'Mira Shah'));
assert.equal(new Set(original.map(row => row.key)).size, original.length);

const live = core.assess(source.records, source.events, source.decisions, source.reviewHistory);
const risk = live.issues.find(issue => issue.kind === 'pending-excess');
const reviewedRisk = memory.decide(source, risk.id, risk.signature, 'Confirmed', 'Controller', 'Payment needs reconciliation.');
assert.equal(attention.build(reviewedRisk, { date }).rows[0].status, 'Payment review');
const dismissedRisk = memory.decide(source, risk.id, risk.signature, 'Dismissed', 'Controller', 'Bank confirmed the second entry is void.');
assert(!attention.build(dismissedRisk, { date }).rows.some(row => row.status === 'Payment review' && row.context.includes('PC-994')));

function review(file, status) {
  const report = firewall.evaluate(file, invoice.id);
  return firewall.reviewInvoice(file, invoice.id, { signature: report.signature, status, author: 'Controller', note: 'Reviewed the delivery evidence.' });
}
const held = review(source, 'Held');
assert(!attention.build(held, { date }).rows.some(row => row.status === 'Available for approval'));
const delivery = core.makeRecord('receipt', { ...invoice.fields, receiptId: 'GR-A40', accepted: '2' });
const corrected = memory.save(held, [delivery]);
assert(attention.build(corrected, { date }).rows.some(row => row.id === invoice.id && row.status === 'Available for approval'));
const approved = review(corrected, 'Approved');
assert(!attention.build(approved, { date }).rows.some(row => row.id === invoice.id && row.route === 'open-verification'));
const changed = memory.save(approved, [core.makeRecord('receipt', { ...delivery.fields, accepted: '1' })]);
assert(attention.build(changed, { date }).rows.some(row => row.id === invoice.id && row.status === 'Approval needs review'));

const letter = 'We will refund the rejected cases by 01 December 2024.';
const tracked = commitments.save(changed, { kind: 'Other', summary: 'Refund rejected cases', source: letter, quote: letter, due: '2024-12-01', author: 'Clerk' });
const intake = { ...tracked, automation: { inbox: [{ id: 'in-1', status: 'Open' }, { id: 'in-2', status: 'Open' }, { id: 'in-3', status: 'Saved' }] } };
const rows = attention.build(intake, { date }).rows;
assert(rows.some(row => row.status === 'Overdue' && row.route === 'open-commitment'));
assert(rows.some(row => row.title === '2 files awaiting import review' && row.route === 'automation'));
assert.deepEqual(attention.build(memory.blank(), { date }).rows, []);
console.log('Passed priority ordering, deduplication, missing receipt and delivery evidence, held invoice recovery, reopened approvals, commitments and intake counts.');
