'use strict';

const assert = require('node:assert/strict');
for (const name of ['engine', 'impact', 'intake', 'memory', 'sourcing', 'actions', 'handover', 'my-work', 'commitments', 'firewall', 'automation-policy']) require(`../dist/${name}.js`);
const { RelayImpact: core, RelayMemory: memory, RelayCommitments: commitments, RelayFirewall: firewall, RelayIntake: intake, RelayMyWork: work } = globalThis;
const source = { orderId: 'JE-917', sku: 'CAP-A6', supplier: 'Trellis Machining Ltd.', currency: 'USD', date: '2026-12-08' };
const record = (kind, fields) => core.makeRecord(kind, { ...source, ...fields }, 'Test source');
const order = record('order', { customer: 'Fieldstone Assembly', quantity: '10', unitPrice: '19.75' });
const quote = record('quote', { quoteId: 'J-Q7', unitPrice: '12.50', fees: '5', available: '20', width: '5 cm' });
const invoice = record('invoice', { invoiceId: 'J-94', quoteId: 'J-Q7', quantity: '10', subtotal: '130.00', tax: '12', total: '142.00' });
const spec = record('spec', { title: 'Cap A6', width: '50 mm' });
const receipt = record('receipt', { receiptId: 'J-R7', accepted: '8', rejected: '0' });
const approve = (file, id, status = 'Approved') => firewall.reviewInvoice(file, id, { author: 'Finance reviewer', note: 'Checked source documents.', signature: firewall.evaluate(file, id).signature, status });
const check = (file, name) => firewall.evaluate(file, invoice.id).checks.find(item => item.name === name);
const blank = memory.blank();
let file = memory.save(blank, [order, quote, invoice, spec]);
assert.equal(check(file, 'Missing goods receipt').state, 'Incomplete');
assert.equal(check(file, 'Approved price').state, 'Incomplete');
assert.throws(() => approve(file, invoice.id), /requires all current checks/);
file = memory.approve(file, spec.id, 'Engineer', 'Named baseline.');
file = firewall.approveQuote(file, quote.id, { author: 'Buyer', note: 'Agreed terms.', revision: 1 });
file = memory.save(file, [receipt, record('receipt', { receiptId: 'OTHER-VENDOR', supplier: 'Unrelated', accepted: '0', rejected: '100' }),
  record('receipt', { receiptId: 'OTHER-SKU', sku: 'CAP-A7', accepted: '100' })]);
assert.equal(check(file, 'Billed units exceed recorded acceptance').state, 'Contradictory');
let raw = core.assess(file.records, file.events, file.decisions, file.reviewHistory).issues.find(item => item.kind === 'receipt-billing-gap');
assert.equal(raw.exposure.cents, 2600);
const held = approve(file, invoice.id, 'Held');
const secondReceipt = record('receipt', { receiptId: 'J-R8', accepted: '2' });
file = memory.save(held, [secondReceipt, secondReceipt]);
assert.equal(firewall.evaluate(file, invoice.id).state, 'Verified');
assert.equal(core.assess(file.records, file.events).receivingByOrder.get(order.id).find(row => row.supplier === source.supplier).accepted, 10);
const baseline = structuredClone(file);
const sim = firewall.simulateOrder(file, invoice.id, 7);
assert.equal(sim.state, 'Contradictory');
assert.equal(sim.valueChange.cents, -5925);
assert(sim.newIssues.some(item => item.kind === 'excess-billed'));
assert.deepEqual(file, baseline);

const allowed = approve(file, invoice.id);
assert(allowed.invoiceReviews.some(item => item.status === 'Held'));
assert(firewall.evaluate(allowed, invoice.id).approval);
const stale = memory.save(allowed, [record('quote', { ...quote.fields, unitPrice: '12.75' })]);
assert.equal(check(stale, 'Approved price').state, 'Incomplete');
assert.equal(firewall.evaluate(stale, invoice.id).approval, undefined);
const paid = memory.save(allowed, [record('payment', { invoiceId: invoice.label, amount: '142', status: 'Settled', paymentId: 'J-T91' })]);
assert.equal(check(paid, 'Prior payments').state, 'Human review');
assert.equal(firewall.evaluate(paid, invoice.id).approval, undefined);

const draft = firewall.draftPolicy(file, { amount: '100', currency: 'USD', effective: '2026-12-01', manager: 'A. Green', author: 'Buyer' });
assert.throws(() => firewall.publishPolicy(draft, { id: draft.invoicePolicyDraft.id, author: ' buyer ' }), /different reviewer/);
const policy = firewall.publishPolicy(draft, { id: draft.invoicePolicyDraft.id, author: 'Supervisor' });
const managerCheck = firewall.evaluate(policy, invoice.id);
assert.equal(managerCheck.state, 'Human review');
const signed = firewall.managerReview(policy, invoice.id, { author: 'a. green', note: 'Agreed.', base: managerCheck.base });
assert.equal(firewall.evaluate(signed, invoice.id).state, 'Verified');
assert(approve(signed, invoice.id).invoiceReviews.at(-1).status === 'Approved');

const message = 'I will reduce the next invoice for JE-917 by $8. Please leave the delivery box at the door.';
const promise = { kind: 'Discount', summary: 'Reduce the next invoice by $8.', quote: 'I will reduce the next invoice for JE-917 by $8.', author: 'Buyer',
  supplier: source.supplier, orderId: source.orderId, due: '2026-12-09', messageDate: '2026-12-07', source: message };
const tracked = commitments.save(file, promise);
assert.equal(commitments.build(tracked, '2026-12-11')[0].status, 'Overdue');
assert.equal(check(tracked, 'Unverified supplier commitment').state, 'Potential risk');
const commitment = commitments.build(tracked)[0];
assert.throws(() => commitments.update(tracked, commitment.id, { revision: 1, status: 'Fulfilled', author: 'Buyer', note: 'Done.' }), /matching receipt or invoice/);
const revised = commitments.update(tracked, commitment.id, { revision: 1, status: 'Fulfilled', author: 'Buyer', note: 'Agreed invoice credit is recorded.', evidenceId: invoice.id });
assert.equal(commitments.build(revised)[0].status, 'Fulfilled');
assert.equal(commitments.build(memory.save(revised, [record('invoice', { ...invoice.fields, total: '140' })]))[0].status, 'Evidence changed');
assert.equal(commitments.candidates({ items: [promise, { ...promise, quote: 'I invented this.' }] }, message).length, 1);

const note = intake.inspect({ name: 'warehouse.csv', text: 'Goods receipt number,Purchase order,SKU,Supplier,Accepted units,Rejected units,Delivery date\nR-821,JE-917,CAP-A6,Trellis Machining,9,1,2026-12-08' });
assert.equal(note.kind, 'receipt');
assert.equal(note.candidates[0].record.fields.accepted, '9');
assert.equal(intake.inspect({ name: 'bank receipt.txt', text: 'Bank transfer receipt\nInvoice reference: JE-221\nPayment reference: TX-9352\nPaid amount: USD 25.49\nPayment status: Settled' }).kind, 'payment');
const demo = memory.example({ team: true });
assert.equal(work.build(demo, { person: 'mira shah' }).assigned.length, 1);
assert.equal(work.build(demo, { person: 'Mira Shah' }).incoming.length, 1);

async function modelAdapter() {
  const commands = ['We will credit $8 on JE-917.', 'हम अगले बिल में ₹800 कम करेंगे।', 'અમે આવતા બિલમાં ₹૮૦૦ ઓછા કરીશું.'];
  for (const [index, source] of commands.entries()) {
    const calls = [];
    const rows = [{ ...promise, quote: source, due: '' }, { ...promise, quote: 'Invented supporting text' }];
    const result = await commitments.extract(source, '2026-12-08', async (url, config) => {
      calls.push(url);
      if (url.endsWith('/api/tags')) return { ok: true, json: async () => ({ models: [{ name: 'qwen2.5:1.5b' }] }) };
      const submitted = JSON.parse(config.body);
      assert.equal(submitted.model, 'qwen2.5:1.5b');
      assert.equal(JSON.parse(submitted.messages[1].content).message, source);
      assert.equal(config.redirect, 'error');
      assert.ok(submitted.format.properties.items);
      return { ok: true, json: async () => ({ message: { content: JSON.stringify({ items: rows }) } }) };
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].quote, commands[index]);
    assert.deepEqual(calls, ['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:11434/api/chat']);
  }
  let requests = 0;
  await assert.rejects(commitments.extract(commands[0], '', async () => {
    requests += 1;
    return { ok: true, json: async () => ({ models: [] }) };
  }), /Install qwen2/);
  assert.equal(requests, 1);
}

modelAdapter().then(() => {
  console.log('Passed pre-approval blocking, exact receipt matching, evidence invalidation, policy sign-off, non-mutating simulation, commitments, employee worklists, and local model adapter validation.');
}).catch(error => { console.error(error); process.exitCode = 1; });
