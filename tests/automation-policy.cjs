const assert = require('node:assert/strict');
for (const file of ['engine', 'impact', 'intake', 'memory', 'automation-policy']) require(`../dist/${file}.js`);

const { route } = globalThis.RelayAutomationPolicy;
const { inspect } = globalThis.RelayIntake;
const { makeRecord } = globalThis.RelayImpact;
const draft = (name, text, overrides = {}) => {
  const input = { name, text, ...overrides };
  return { input, analysis: inspect(input), sourceId: `test:${name}` };
};
const automate = (docs, records = []) => route(docs, records, { autoSave: true });
const orderHeader = 'Purchase order,Customer,SKU,Quantity,Needed by';
const first = draft('new-order.csv', `${orderHeader}\nPO-9002,North Studio,CRATE-9,7,2027-02-05`);
const second = draft('second-order.tsv', `${orderHeader}\nPO-9003,South Studio,RACK-1,2,2027-02-07`.replaceAll(',', '\t'));
const quoteHeader = 'Quote number,Supplier,Purchase order,SKU,Available quantity,Unit price,Freight and fees,Currency,Lead days,Document date';
const quote = draft('north-studio-quotes.csv', `${quoteHeader}\nQT-841,Peak Hardware,PO-9002,CRATE-9,7,440,20,INR,2 business days,2026-12-01`);
const listing = draft('listing.txt', 'Product listing catalog\nProduct name: Rack kit\nSKU: RACK-1\nWeight: 4 kg\nPack quantity: 2\nCable length: 3 m');
const proofText = 'Packaging proof\nSKU: CRATE-9\nBarcode: 123456789012\nWarning: Store dry\nPack quantity: 5';
const packaging = draft('print-proof.txt', proofText);
const invoice = draft('bill.txt', 'Invoice no: BL-792\nVendor: Test Metal\nTaxable amount: 678.99\nTax: 81.48\nAmount due: 760.47');
const payment = draft('transfer.csv', 'Transaction ID,Invoice Reference,Payee,Paid Amount,Payment Status\nUF-19,BL-792,Test Metal,760.47,Settled');
const spec = draft('engineering-spec.txt', 'Approved specification\nSKU: CRATE-9\nVoltage: 24 V\nCurrent: 1 A\nMounting width: 12 cm\nConnector: USB-C');

const reviewed = route([first], []);
assert.equal(reviewed.save.length, 0);
assert.match(reviewed.review[0].reasons.join(), /requires review of every new record/);
assert.equal(reviewed.review[0].sourceId, first.sourceId);
assert.equal(route([first], [], { autoSave: 'true' }).save.length, 0);
const baseline = automate([first, second, quote, listing, packaging, invoice, payment, spec]);
assert.deepEqual(baseline.save.map(record => record.type), ['order', 'order', 'quote', 'listing', 'packaging']);
assert.deepEqual(baseline.review.map(entry => entry.analysis.kind), ['invoice', 'payment', 'spec']);
assert(baseline.review.every(entry => entry.analysis.candidates.every(item => item.automationReasons.length > 0)));
assert.deepEqual(baseline.outcomes[0], { index: 0, saved: 1, review: 0, unchanged: 0 });
assert.deepEqual(baseline.outcomes[5], { index: 5, saved: 0, review: 1, unchanged: 0 });
const stored = globalThis.RelayMemory.save(globalThis.RelayMemory.blank(), baseline.save).records;
const unchanged = automate([first, second], stored);
assert.equal(unchanged.save.length, 0);
assert.equal(unchanged.review.length, 0);
assert.equal(unchanged.unchanged, 2);
const same = automate([first, draft('copy.csv', first.input.text)]);
assert.equal(same.save.length, 1);
assert.equal(same.unchanged, 1);

const revision = draft('changed-order.csv', first.input.text.replace(',7,', ',8,'));
assert.match(automate([revision], stored).review[0].reasons.join(), /already exists/);
const oldId = { ...first.analysis.candidates[0].record, identity: 'order:replacement|crate9', fields: { ...first.analysis.candidates[0].record.fields, orderId: 'Replacement' } };
assert.match(automate([first], [oldId]).review[0].reasons.join(), /already exists/);
const conflict = automate([first, revision]);
assert.equal(conflict.save.length, 0);
assert.equal(conflict.review.length, 2);
assert(conflict.review.every(entry => entry.reasons.some(reason => reason.includes('disagree'))));
const extraLine = draft('extra.csv', first.input.text.replace('CRATE-9', 'CRATE-8'));
assert.match(automate([extraLine], stored).review[0].reasons.join(), /adds a line to an existing order/);
const partial = draft('partial.csv', `${first.input.text}\nPO-9002,North Studio,CRATE-8,0,2027-02-05`);
assert.equal(automate([partial]).save.length, 0);
assert.match(automate([partial]).review[0].analysis.candidates[0].automationReasons.join(), /Another line/);

const malformed = draft('invoice.txt', 'No document data is present');
assert.equal(automate([malformed]).save.length, 0);
assert.equal(automate([{ input: { name: 'damaged.xlsx' }, analysis: { error: 'Unreadable' } }]).review.length, 1);
assert.match(automate([draft('orders.csv', `${orderHeader}\n${Array.from({ length: 251 }, (_, i) => `PO-${i},South Studio,RACK-1,2,2027-02-07`).join('\n')}`)]).review[0].reasons.join(), /partly read/);
assert.match(automate([draft('orders.xlsx', '', { rows: [orderHeader.split(','), ['PO-561', 'South Studio', 'RACK-1', '2', '2027-02-07']], truncated: true })]).review[0].reasons.join(), /partly read/);
assert.match(automate([draft('proof.jpg', proofText, { confidence: 83 })]).review[0].reasons.join(), /OCR confidence/);
assert.equal(automate([draft('proof.jpg', proofText, { confidence: 98 })]).save.length, 1);
assert.match(automate([draft('quote.csv', quote.input.text.replace(',INR,', ',,'))]).review[0].reasons.join(), /explicit currency/);
const previousBarcode = makeRecord('packaging', { barcode: '123456789012', warning: 'Store dry' });
assert.match(automate([packaging], [previousBarcode]).review[0].reasons.join(), /without a SKU/);

console.log('Passed conservative routing, classification and OCR gates, idempotency, conflicts, grouped lines, truncation, and currency checks.');
