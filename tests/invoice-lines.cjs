'use strict';

const assert = require('node:assert/strict');
for (const name of ['engine', 'impact', 'intake', 'memory', 'sourcing', 'actions', 'order-desk', 'firewall', 'suppliers', 'automation-policy']) require(`../dist/${name}.js`);
const { RelayImpact: core, RelayMemory: memory, RelayIntake: intake, RelayFirewall: firewall, RelayOrderDesk: desk } = globalThis;
const source = { orderId: 'PO-800', supplier: 'Ridgewell Parts LLP', currency: 'USD', date: '2026-12-01' };
const make = (kind, f) => core.makeRecord(kind, { ...source, ...f }, 'Fixture');
const order = (sku, quantity) => make('order', { sku, quantity, unitPrice: '2' });
const skuA = 'GA-10', skuB = 'GA-11';
const a = order(skuA, '20'), b = order(skuB, '20');
const q1 = make('quote', { sku: skuA, quoteId: 'Q-101', unitPrice: '2.10', fees: '3.50', pack: '1', promisedDelivery: '2026-12-01' });
const q2 = make('quote', { sku: skuB, quoteId: 'Q-102', unitPrice: '4.25', fees: '0', pack: '1', promisedDelivery: '2026-12-03' });
const refA = make('spec', { sku: skuA, title: 'Cable clamp', pack: '1' });
const refB = make('spec', { sku: skuB, title: 'Drain ferrule', pack: '1' });
const receiptA = make('receipt', { sku: skuA, receiptId: 'GR-AA', accepted: '10' });
const receiptB = make('receipt', { sku: skuB, receiptId: 'GR-BB', accepted: '5' });
const columns = 'Invoice Number,Supplier,Invoice Date,Currency,Subtotal,Tax,Invoice Total,Line Number,Purchase Order,SKU,Quantity,Line Subtotal,Quote Reference,Line Freight';
const table = [
  columns,
  'I-271,Ridgewell Parts,2026-12-02,USD,32.75,1.25,34.00,1,PO-800,GA-10,5,11.50,Q-101,1.00',
  'I-271,Ridgewell Parts LLP,2026-12-02,USD,,,,2,PO-800,GA-11,5,21.25,Q-102,0'
].join('\n');
const doc = intake.inspect({ name: 'invoice-split.xlsx', text: table });
assert.equal(doc.kind, 'invoice');
assert.equal(doc.candidates.length, 1);
const invoice = doc.candidates[0].record;
assert.equal(core.invoiceDetails(invoice).subtotal, 3275);
assert.equal(core.invoiceDetails(invoice).rows.length, 2);
assert.match(intake.inspect({ name: 'invoice-conflict.csv', text: table.replace('USD,,,,2,', 'USD,,,35,2,') }).error, /disagree/);
assert.equal(intake.inspect({ name: 'other-invoice.csv', text: table.replace('I-271,Ridgewell Parts LLP', 'I-271,Oakland Components') }).candidates.length, 2);
const qualified = new Set([invoice, q1, q2, refA, refB, a, b, receiptA]);
let file = memory.save(memory.blank(), [...qualified]);
for (const spec of [refA, refB]) file = memory.approve(file, spec.id, 'Engineering', 'Approved source.');
for (const quote of [q1, q2]) file = firewall.approveQuote(file, quote.id, { revision: 1, author: 'Buyer', note: 'Agreed price.' });
const inspect = (state, item = invoice) => firewall.evaluate(state, item.id);
assert(inspect(file).checks.some(item => item.name === 'Line 2 · GA-11 · Missing goods receipt'));
assert.equal(inspect(file).state, 'Incomplete');
const corrected = memory.save(file, [receiptB]);
assert.equal(inspect(corrected).state, 'Verified');
const reviewed = firewall.reviewInvoice(corrected, invoice.id, { status: 'Approved', signature: inspect(corrected).signature,
  author: 'Reviewer', note: 'Checked original invoice and both lines.' });
assert(inspect(reviewed).approval);
assert.equal(desk.build(reviewed).find(row => row.order.id === a.id).ledger.length, 0);
assert(desk.build(reviewed).find(row => row.order.id === a.id).sharedInvoices.some(record => record.id === invoice.id));
const wrongTotal = make('invoice', { ...invoice.fields, subtotal: '33.75', tax: '1.25', total: '35.00' });
const disagree = memory.save(reviewed, [wrongTotal]);
assert.equal(inspect(disagree).state, 'Contradictory');
assert(!inspect(disagree).approval);
assert(inspect(disagree).checks.some(item => item.name === 'Invoice lines do not reconcile to the subtotal'));

const makeAdditional = (id, date, line, subtotal) => make('invoice', {
  invoiceId: id, date, invoiceItems: line, subtotal, total: subtotal, tax: '0'
});
const additional = makeAdditional('I-272', '2026-12-03', '1|PO-800|GA-10|8|20.30|Q-101|3.50', '20.30');
const over = memory.save(reviewed, [additional]);
assert(inspect(over).checks.some(item => item.name === 'Combined freight exceeds the quote allowance'));
const assessment = state => core.assess(state.records, state.events, state.decisions, state.reviewHistory);
const reconciled = assessment(over).receivingByOrder.get(a.id)[0];
assert.equal(reconciled.billed, 13);
assert.equal(reconciled.coverage.get(invoice.id).uncovered, 0);
assert.equal(reconciled.coverage.get(additional.id).uncovered, 3);
assert(inspect(over, additional).checks.some(item => item.name.includes('Goods acceptance') && item.evidence.some(line => line.includes('3 billed units'))));
const withSameDate = memory.save(over, [make('invoice', { ...additional.fields, date: '2026-12-02' })]);
assert.equal(assessment(withSameDate).receivingByOrder.get(a.id)[0].coverage.get(invoice.id).uncovered, null);
const dollarMismatch = makeAdditional('C-21', '2026-12-03', '1|PO-800|GA-10|1|INR 2.10|Q-101|0', '2.10');
assert.equal(core.invoiceDetails(dollarMismatch).rows.length, 0);
const repeated = makeAdditional('C-22', '2026-12-03', '1|PO-800|GA-10|1|2.10|Q-101\n1|PO-800|GA-11|1|4.25|Q-102', '6.35');
assert(core.invoiceDetails(repeated).errors.some(item => item.includes('more than once')));
const wrongItem = firewall.simulateOrder(reviewed, invoice.id, 1, b.id);
assert.equal(wrongItem.state, 'Contradictory');
assert.equal(wrongItem.order.id, b.id);
assert.equal(core.invoiceDetails(invoice).rows[1].fields.sku, skuB);
const pay = make('payment', { paymentId: 'TX-51', invoiceId: invoice.label, status: 'Settled', amount: '35' });
const paid = assessment(memory.save(reviewed, [pay])).issues.find(item => item.kind === 'paid-excess');
assert.equal(paid.exposure.cents, 100);
const rejected = globalThis.RelayAutomationPolicy.route([{ analysis: doc, input: { name: 'invoice.csv' } }], [], { autoSave: true });
assert.equal(rejected.save.length, 0);
assert.equal(rejected.review.length, 1);
const history = state => globalThis.RelaySuppliers.build(state, { date: '2026-12-05' }).get(core.supplierKey(source.supplier));
const warm = history(file);
assert.equal(warm.deliveries.find(item => item.order.id === a.id).status, 'First acceptance on time');
assert.equal(warm.deliveries.find(item => item.order.id === b.id).status, 'Past due · acceptance unrecorded');
assert.equal(history(memory.save(file, [make('receipt', { ...receiptB.fields, date: '2026-12-04' })])).deliveries
  .find(item => item.order.id === b.id).status, 'First acceptance late');
const changedDate = memory.save(file, [make('quote', { ...q2.fields, promisedDelivery: '2026-12-07' })]);
assert(!history(changedDate).deliveries.some(item => item.order.id === b.id));
console.log('Passed multi-line import, exact totals, receipt isolation and allocation, cumulative freight, one payment reconciliation per invoice, per-line simulations, and supplier delivery evidence.');
