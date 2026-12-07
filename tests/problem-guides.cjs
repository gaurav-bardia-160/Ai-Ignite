'use strict';

const assert = require('node:assert/strict');
require('../dist/problem-guides.js');
const guides = globalThis.RelayProblemGuides;
const initial = { schema: 6, version: 11, records: [], events: [], decisions: {}, reviewHistory: [
  { id: 'a', status: 'Confirmed', kind: 'pending-excess' },
  { id: 'a', status: 'Confirmed', kind: 'pending-excess' },
  { id: 'b', status: 'Confirmed', kind: 'paid-excess' },
  { id: 'c', status: 'Confirmed', kind: 'paid-excess' },
  { id: 'c', status: 'Dismissed', kind: 'paid-excess' },
  { id: 'd', status: 'Action approved', kind: 'paid-excess' },
  { id: 'e', status: 'Confirmed', kind: 'invoice-math' },
  { id: 'e', status: 'Reopened', kind: 'invoice-math' },
  { id: 'f', status: 'Confirmed', kind: 'custom-issue' }
] };
const clone = structuredClone(initial);
assert.deepEqual(guides.build(initial).slice(0, 1).map(({ key, confirmed }) => [key, confirmed]), [['payments', 2]]);
const [payments] = guides.build(initial, { topic: 'payments' });
assert.deepEqual(payments.findings.map(({ kind, count }) => [kind, count]), [['paid-excess', 1], ['pending-excess', 1]]);
assert.equal(guides.build(initial, { topic: 'invoices' })[0].confirmed, 0);
assert.deepEqual(guides.build(initial, { query: 'late delivery' }).map(({ key }) => key), ['suppliers']);
assert.deepEqual(guides.build(initial, { query: 'missing invoice' }).map(({ key }) => key), ['payments']);
assert.deepEqual(guides.build(initial, { query: 'barcode', topic: 'orders' }), []);
assert.equal(guides.topicFor('copy-proof-conflict'), 'productCopy');
assert.equal(guides.topicFor('constructor'), '');

const values = { topic: 'payments', revision: '0', title: 'Check a transfer', author: 'Hamid J.',
  steps: '1. Check the bank receipt.\r\n\r\n- Match the remittance reference.', escalate: 'Refer discrepancies to the accounts desk.' };
const first = guides.save(initial, values, { timestamp: '2026-12-07T08:00:00.000Z' });
assert.deepEqual(initial, clone);
assert.equal(first.version, initial.version);
assert.deepEqual(first.problemGuides.payments.steps, ['Check the bank receipt.', 'Match the remittance reference.']);
assert.equal(first.problemGuides.payments.author, values.author);
assert.deepEqual(guides.build(first, { query: 'réMITTANCE receipt' }).map(({ title }) => title), ['Check a transfer']);
assert.throws(() => guides.save(first, values), /changed/);
assert.throws(() => guides.save(first, { ...values, revision: '1', steps: ' ' }), /ten steps/);
assert.throws(() => guides.save(first, { ...values, revision: '1', steps: 'a'.repeat(251) }), /250 characters/);
assert.throws(() => guides.save(first, { ...values, topic: '__proto__' }), /topic/);
assert.strictEqual(guides.save(first, { ...values, revision: '1' }), first);

const next = guides.save(first, { ...values, revision: '1', author: 'Maya F.', steps: '<img src="x">\nConfirm the statement date.' },
  { timestamp: '2026-12-07T10:00:00.000Z' });
const working = next.problemGuides.payments;
assert.equal(working.revision, 2);
assert.equal(working.history.length, 2);
assert.equal(working.history[0].author, 'Hamid J.');
assert.equal(working.history[1].author, 'Maya F.');
assert.deepEqual(working.history[0].steps, first.problemGuides.payments.steps);
assert.equal(guides.build(next, { query: 'remittance receipt' }).length, 0);
assert.equal(guides.build(next, { topic: 'payments' })[0].confirmed, 2);

const escaping = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const ui = { esc: escaping, option: value => value, badge: value => value, headline: value => value };
const markup = guides.render(next, ui, { guideTopic: 'payments' });
assert.match(markup, /data-business-form="guide-search"/);
assert.match(markup, /data-business-form="guide-save"/);
assert.match(markup, /data-guide-topic="payments" open/);
assert.match(markup, /2 confirmed findings/);
assert.match(markup, /Recorded overpayment · 1/);
assert.match(markup, /&lt;img src=&quot;x&quot;&gt;/);
assert(!markup.includes('<img src='));
assert.match(markup, /Guide history/);
console.log('Passed offline problem guide search, confirmation counts, optimistic revisions, and escaped team-authored steps.');
