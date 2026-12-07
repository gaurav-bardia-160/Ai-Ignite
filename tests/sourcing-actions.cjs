'use strict';

const assert = require('node:assert/strict');
for (const name of ['engine', 'impact', 'intake', 'memory', 'sourcing', 'actions']) require(`../dist/${name}.js`);
const { RelayImpact: core, RelayMemory: memory, RelaySourcing: sourcing, RelayActions: actions, RelayIntake: intake } = globalThis;
const create = (kind, fields) => core.makeRecord(kind, fields, 'Unseen test');
const friday = '2026-12-04';
const order = create('order', { orderId: 'PO-881', sku: 'MX-72', quantity: '8', due: '2026-12-07', unitPrice: '20.50', currency: 'USD' });
const quote = (name, fields = {}) => create('quote', { quoteId: name, orderId: 'PO-881', sku: 'MX-72', supplier: name,
  date: friday, leadDays: '1 business day', currency: 'USD', available: '6', fees: '0.25', unitPrice: '8.50', ...fields });
const reference = create('spec', { sku: 'MX-72', cable: '1 m', voltage: '12 V DC' });
const match = { cable: '100 cm', voltage: '12 V DC' };
const a = quote('Birch Fabrication', { ...match, available: '6', minQuantity: '2', unitPrice: '5.05', fees: '0.76', validThrough: friday });
const b = quote('Copper Trading', { ...match, available: '4', minQuantity: '3', unitPrice: '5.10', fees: '1.21' });
const c = quote('Hearth Engineering', { ...match, available: '8', unitPrice: '8.00', fees: '0.00' });
const expired = quote('Expired', { ...match, available: '8', date: '2026-12-01', validThrough: '2026-12-03', unitPrice: '1' });
const late = quote('Late', { ...match, leadDays: '2 business days' });
const wrong = quote('Different SKU', { ...match, sku: 'MX-73', available: '8' });
const withdrawn = quote('Withdrawn', { ...match, status: 'withdrawn' });
const minimum = quote('Invalid MOQ', { ...match, available: '3', minQuantity: '4' });
const invalidSpec = quote('Wrong voltage', { ...match, voltage: '24 V DC' });
const solved = sourcing.solve(order, [a, b, c, expired, late, wrong, withdrawn, minimum, invalidSpec], reference, { start: friday });
assert.deepEqual(solved.best.allocations.map(offer => [offer.quote.label, offer.units, offer.cost, offer.eta]), [
  [a.label, 5, 2601, '2026-12-07'], [b.label, 3, 1651, '2026-12-07']
]);
assert.deepEqual(solved.best.cost, { cents: 4252, currency: 'USD' });
assert.equal(solved.single.cost.cents, 6400);
assert.equal(solved.saving, 2148);
assert.equal(solved.contribution.cents, 12148);
assert.deepEqual(solved.offers.filter(offer => offer.blocked.length).map(offer => offer.quote.id), [expired, late, wrong, withdrawn, minimum, invalidSpec].map(record => record.id));
assert.equal(sourcing.solve(order, [a, b], reference, { start: friday, limit: 1 }).best, null);
assert.equal(sourcing.solve(order, [quote('Partial spec', { voltage: '12 V DC', unitPrice: '0.01', available: '9' }), c], reference, { start: friday }).best.allocations[0].quote.id, c.id);

const sameVendor = quote('Second quote', { ...match, supplier: 'Birch Fabrication Ltd.', available: '4' });
assert.equal(sourcing.solve(order, [a, sameVendor], reference, { start: friday }).best, null);
const otherCurrency = quote('Other currency', { ...match, currency: 'EUR' });
const withoutCurrency = { ...order, fields: { ...order.fields, unitPrice: '', currency: '' } };
assert.match(sourcing.solve(withoutCurrency, [a, otherCurrency], reference, { start: friday }).problems[0], /different currencies/);
assert.equal(sourcing.solve(order, [a, b], reference, { start: '2026-12-08' }).best, null);
assert.equal(core.date('Feb 29, 2026'), null);
assert.equal(core.date('29 Feb 2028'), core.date('2028-02-29'));

const imported = intake.inspect({ name: 'supplier-offer.csv', text: 'Quote Number,Supplier,Purchase Order,SKU,Available,MOQ,Unit Price,Freight,Lead Days,Document Date,Valid Until,Currency\n'
  + 'KT-521,Falcon Tooling,PO-881,MX-72,20,4,8.25,0.95,1 business day,2026-12-04,2026-12-09,USD' });
assert.equal(imported.kind, 'quote');
assert.equal(imported.candidates[0].record.fields.minQuantity, '4');
assert.equal(imported.candidates[0].record.fields.validThrough, '2026-12-09');

// Compare against exhaustive allocations on varied small orders.
let seed = 97;
const next = max => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
for (let index = 0; index < 36; index++) {
  const quantity = 3 + next(9), limit = 1 + next(3);
  const offers = Array.from({ length: 5 }, (_, i) => {
    const available = 1 + next(7);
    return { supplier: 'Supplier ' + (i % 4), available, minimum: 1 + next(available), price: 100 + next(251), fees: next(220) };
  });
  let least = Infinity;
  function enumerate(i, remaining, cents, suppliers) {
    if (!remaining) { least = Math.min(least, cents); return; }
    if (i === offers.length) return;
    const { supplier, minimum, available, price, fees } = offers[i];
    enumerate(i + 1, remaining, cents, suppliers);
    if (suppliers.length === limit || suppliers.includes(supplier)) return;
    for (let units = minimum; units <= Math.min(remaining, available); units++) {
      enumerate(i + 1, remaining - units, cents + price * units + fees, [...suppliers, supplier]);
    }
  }
  enumerate(0, quantity, 0, []);
  const offersAsQuotes = offers.map(({ supplier, available, minimum, price, fees }, i) => quote('Bid ' + i, {
    supplier, available, minQuantity: minimum, unitPrice: (price / 100).toFixed(2), fees: (fees / 100).toFixed(2)
  }));
  assert.equal(sourcing.solve(order, offersAsQuotes, null, { start: friday, quantity, limit }).best?.cost.cents ?? Infinity, least);
}

const demo = memory.example();
const suggested = actions.build(demo, { date: friday }).find(row => row.issue.kind === 'pending-excess');
assert.equal(suggested.priority, 'Urgent');
assert.equal(suggested.issue.certainty, 'Projected');
assert.equal(suggested.suggestedDue, friday);
assert(suggested.orderIds.includes(demo.records.find(record => record.label === 'PO-6014').id));
const createAction = { assignee: 'M. Shah', due: friday, status: 'In progress', note: 'Checking the bank ledger.',
  revision: 0, evidence: suggested.evidence };
const started = actions.save(demo, suggested.id, createAction, { date: friday });
assert.equal(started.version, demo.version);
assert.equal(started.actions[suggested.id].history.length, 1);
assert.throws(() => actions.save(started, suggested.id, createAction, { date: friday }), /action changed/);
assert(actions.build(started, { date: '2026-12-05' }).find(row => row.id === suggested.id).overdue);
const done = actions.save(started, suggested.id, { ...createAction, status: 'Done', note: 'Compared with settlement receipts.', revision: 1 }, { date: friday });
assert(actions.build(done).find(row => row.id === suggested.id).done);
assert.deepEqual(done.decisions, demo.decisions);
assert.equal(demo.actions, undefined);

const pending = done.records.find(record => record.label === 'BANK-87');
const revise = fields => memory.save(done, [create('payment', { ...pending.fields, ...fields })]);
const revised = revise({ amount: '1000' });
const resurfaced = actions.build(revised).find(row => row.id === suggested.id);
assert(resurfaced.changed && !resurfaced.done);
assert.equal(resurfaced.task.history.length, 2);
assert.throws(() => actions.save(revised, suggested.id, { ...createAction, revision: 2 }), /finding or action changed/);
const cleared = revise({ status: 'Reversed' });
assert(actions.build(cleared).find(row => row.id === suggested.id).cleared);
console.log('Supplier allocation and action queue checks passed, including independent allocation enumeration, term restrictions, and evidence revision tracking.');
