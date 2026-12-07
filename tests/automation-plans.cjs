'use strict';

const assert = require('node:assert/strict');
for (const name of ['engine', 'impact', 'memory', 'sourcing', 'actions', 'automation-plans']) require(`../dist/${name}.js`);

const core = globalThis.RelayImpact;
const memory = globalThis.RelayMemory;
const { build } = globalThis.RelayAutomationPlans;
const demo = memory.example();
const date = demo.records.find(record => record.type === 'quote').fields.date;
const untouched = structuredClone(demo);
const result = build(demo, { today: date });
assert.deepEqual(demo, untouched);
assert.equal(result.issues[0].kind, 'pending-excess');
assert.equal(result.issues[0].priority, 'Urgent');
assert.equal(result.issues[0].exposure.cents, 1215400);

const supplier = result.recommendations.find(item => item.kind === 'supplier');
assert.equal(supplier.supplier, 'Coastline Supply');
assert.equal(supplier.proposal, 'Shortlist');
assert.deepEqual(supplier.cost, { cents: 1032000, currency: 'INR' });
assert.deepEqual(supplier.specFieldsMatched, ['Voltage']);
assert(supplier.reasons.some(reason => reason.includes('1 unit short')));

const split = result.recommendations.find(item => item.title.includes('PO-6031'));
assert.equal(split.proposal, 'Split allocation');
assert.deepEqual(split.cost, { cents: 419000, currency: 'INR' });
assert.deepEqual(split.allocations.map(({ units }) => units), [6, 4]);
assert.equal(result.recommendations.length, 2);
assert(result.recommendations.every(item => item.kind === 'supplier'));
assert(result.recommendations.every(item => item.review === 'Review required'));

const issue = core.assess(demo.records, demo.events).issues.find(item => item.kind === 'pending-excess');
const reviewed = memory.decide(demo, issue.id, issue.signature, 'Confirmed', 'R. Patel', 'Reconcile the duplicate settlement.');
assert(!build(reviewed, { today: date }).issues.some(item => item.id === issue.id));

const fixedDate = '2026-12-04';
const order = { orderId: 'PO-9828', sku: 'ITEM-4', quantity: '4', status: 'Accepted', due: '2026-12-07' };
const quote = { orderId: order.orderId, sku: order.sku, available: '8', fees: '0', date: fixedDate, leadDays: '1 business day' };
const file = (kindFields, approved = []) => {
  const records = kindFields.map(([kind, fields]) => core.makeRecord(kind, fields, 'Test record'));
  let state = memory.save(memory.blank(), records);
  for (const sku of approved) state = memory.approve(state, records.find(item => item.type === 'spec' && item.fields.sku === sku).id, 'R. Patel', 'Confirmed the specification.');
  return state;
};
const crossCurrency = file([
  ['order', order],
  ['quote', { ...quote, quoteId: 'C-1', supplier: 'Supplier One', unitPrice: 'USD12.50' }],
  ['quote', { ...quote, quoteId: 'C-2', supplier: 'Supplier Two', unitPrice: '450.50 INR' }]
]);
const currencyChoice = build(crossCurrency, { today: fixedDate }).recommendations[0];
assert.equal(currencyChoice.proposal, 'Clarify');
assert(currencyChoice.summary.includes('different currencies'));

const inUsd = file([
  ['order', { ...order, currency: 'USD' }],
  ['quote', { ...quote, quoteId: 'C-1', supplier: 'Supplier One', unitPrice: 'USD12.50' }],
  ['quote', { ...quote, quoteId: 'C-2', supplier: 'Supplier Two', unitPrice: '450.50 INR' }]
]);
const onlyUsd = build(inUsd, { today: fixedDate }).recommendations[0];
assert.deepEqual(onlyUsd.cost, { cents: 5000, currency: 'USD' });

const coverage = file([
  ['order', order],
  ['spec', { sku: order.sku, voltage: '24 V DC', current: '1000 mA' }],
  ['quote', { ...quote, quoteId: 'Q-1', supplier: 'Partial Supply', unitPrice: '500', voltage: '24 V DC' }],
  ['quote', { ...quote, quoteId: 'Q-2', supplier: 'Matched Supply', unitPrice: '530', voltage: '24 V DC', current: '1 A' }],
  ['quote', { ...quote, quoteId: 'Q-3', supplier: 'Wrong Voltage', unitPrice: '400', voltage: '12 V DC', current: '1 A' }],
  ['quote', { ...quote, quoteId: 'Q-4', supplier: 'Late Supplier', unitPrice: '350', voltage: '24 V DC', current: '1 A', leadDays: '2 business days' }]
], [order.sku]);
const strongest = build(coverage, { today: fixedDate }).recommendations[0];
assert.equal(strongest.supplier, 'Matched Supply');
assert.deepEqual(strongest.specFieldsMatched, ['Voltage', 'Current']);
assert(strongest.reasons.some(reason => reason.includes('Wrong Voltage')));
assert(strongest.reasons.some(reason => reason.includes('Late Supplier')));

const ambiguousQuotes = file([
  ['order', order],
  ['order', { ...order, sku: 'ITEM-5', status: 'Cancelled' }],
  ['quote', { ...quote, sku: '', quoteId: 'B-1', supplier: 'Unspecified SKU', unitPrice: '222' }]
]);
const missingSku = build(ambiguousQuotes, { today: fixedDate }).recommendations[0];
assert.equal(missingSku.proposal, 'Clarify');
assert.equal(missingSku.quoteId, undefined);

assert.deepEqual(build(memory.blank(), { today: fixedDate }), { generatedFor: fixedDate, issues: [], recommendations: [], counts: { issues: 0, supplier: 0 } });
console.log('Automation planning checks passed: prioritisation, same-currency costs, quoted capacity and dates, approved specifications, and review-only behavior.');
