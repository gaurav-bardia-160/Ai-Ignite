const assert = require('node:assert/strict');
for (const script of ['engine', 'impact', 'memory', 'order-desk']) require(`../dist/${script}.js`);
const core = globalThis.RelayImpact;
const memory = globalThis.RelayMemory;
assert.equal(core.currencyOf({ total: 'USD720.00' }), 'USD');
const order = { orderId: 'PO-17', sku: 'BOX-41', customer: 'Northlight Studio', quantity: '10', unitPrice: '175.25', currency: 'USD', due: '2027-02-10' };
const invoice = { orderId: order.orderId, sku: order.sku, supplier: 'Harbour Components', quantity: '6', subtotal: '720', tax: '0', total: '720', currency: 'USD' };
const quote = { orderId: order.orderId, sku: order.sku, supplier: invoice.supplier, available: '10', unitPrice: '120', fees: '1', currency: 'USD', date: '2027-02-02', leadDays: '3' };
let file = memory.save(memory.blank(), [
  ['order', order], ['order', { ...order, sku: 'BOX-42' }],
  ['quote', { ...quote, quoteId: 'Q-1' }], ['quote', { ...quote, quoteId: 'Q-2', unitPrice: '121.25' }],
  ['quote', { ...quote, quoteId: 'Q-WRONG', sku: 'BOX-99' }], ['quote', { ...quote, quoteId: 'Q-UNASSIGNED', sku: '' }],
  ['invoice', { ...invoice, invoiceId: 'INV-41' }], ['invoice', { ...invoice, invoiceId: 'INV-42' }],
  ['payment', { invoiceId: 'INV-41', paymentId: 'TX-41', supplier: invoice.supplier, amount: '725.01', currency: 'USD', status: 'Paid' }],
  ['payment', { invoiceId: 'INV-42', paymentId: 'TX-42', supplier: invoice.supplier, amount: '500', currency: 'EUR', status: 'Paid' }],
  ['payment', { invoiceId: 'INV-UNKNOWN', paymentId: 'TX-UNKNOWN', supplier: invoice.supplier, amount: '2', currency: 'USD', status: 'Paid' }],
  ['listing', { sku: order.sku, title: 'Box kit', pack: '6' }], ['packaging', { sku: order.sku, pack: '4' }]
].map(([type, fields]) => core.makeRecord(type, fields)));
const all = core.assess(file.records, file.events, file.decisions, file.reviewHistory);
const kinds = all.issues.map(issue => issue.kind);
assert(kinds.includes('cumulative-billed'));
assert(kinds.includes('copy-proof-conflict'));
assert(kinds.includes('order-item-conflict'));
assert(kinds.includes('order-item-missing'));
assert(kinds.includes('unmatched-payment'));
assert(kinds.includes('payment-currency'));
const desk = globalThis.RelayOrderDesk.build(file, all);
const target = desk.find(item => item.order.fields.sku === order.sku);
assert.equal(target.status, 'Review needed');
assert.deepEqual(target.ledger, [{ currency: 'USD', invoiced: 144000, paid: 72501, open: 72000, excess: 501 }]);
assert.equal(target.stages[1].collected.length, 2);
assert.equal(target.stages[2].collected.length, 4);
assert(!target.findings.some(item => item.kind === 'unmatched-payment'));
assert(target.stages[3].gaps.includes('Approved specification'));
const other = desk.find(item => item.order.fields.sku === 'BOX-42');
assert.equal(other.stages[1].collected.length, 0);
assert.equal(other.ledger.length, 0);
assert(!other.findings.some(item => item.kind === 'cumulative-billed' || item.kind === 'copy-proof-conflict'));
const first = file.records.find(item => item.label === 'Q-1');
const second = file.records.find(item => item.label === 'Q-2');
const scenario = core.scenario(target.order, first, second, 10, '2027-02-02');
assert.equal(scenario.orderValue.cents, 175250);
assert.deepEqual(scenario.contribution.map(item => item.cents), [55150, 53900]);
const foreign = core.scenario(target.order, first, { ...second, fields: { ...second.fields, currency: 'EUR' } }, 10, '2027-02-02');
assert.equal(foreign.contribution[1], null);
assert.equal(foreign.difference, null);
const cumulative = all.issues.find(item => item.kind === 'cumulative-billed');
file = memory.decide(file, cumulative.id, cumulative.signature, 'Confirmed', 'Reviewer', 'Supplier confirmed invoice lines.');
assert(!globalThis.RelayOrderDesk.build(file).find(item => item.order.id === target.order.id).findings.some(item => item.id === cumulative.id));
console.log('Passed order isolation, cumulative billing, settlement balances, listing and proof matching, unresolved payments, and quote contribution.');
