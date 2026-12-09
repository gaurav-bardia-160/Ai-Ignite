'use strict';

const assert = require('node:assert/strict');
for (const name of ['engine', 'impact', 'revisions']) require(`../dist/${name}.js`);
const { RelayImpact: core, RelayRevisions: revisions } = globalThis;
const invoice = fields => core.makeRecord('invoice', { invoiceId: 'FX-418', supplier: 'Canyon Fasteners', currency: 'USD', ...fields });
const saved = invoice({ date: '2026-12-08', subtotal: '30', tax: '2.40', total: '32.40', quantity: '10' });
const newer = invoice({ date: '8 Dec 2026', subtotal: 'USD 30.00', tax: '3.30', total: '$33.30', quantity: '010' });
const diff = revisions.compare(saved, newer);
assert.deepEqual(diff.changes.map(item => item.key), ['tax', 'total']);
assert.deepEqual(diff.formats.map(item => item.key), ['quantity', 'subtotal', 'date']);
assert(revisions.compare(saved, invoice({ currency: 'EUR', total: '32.400' })).changes.some(item => item.key === 'total'));

const spec = fields => core.makeRecord('spec', { sku: 'FP-52', ...fields });
const approved = spec({ width: '50 mm', weight: '1000 g', voltage: '24 V DC', cable: '>2 m' });
const amended = spec({ width: '5 cm', weight: '1 kg', voltage: '24 V AC', cable: '3 m' });
const reviewed = revisions.compare(approved, amended);
assert.deepEqual(reviewed.changes.map(item => item.key), ['voltage', 'cable']);
assert.deepEqual(reviewed.formats.map(item => item.key), ['width', 'weight']);

const lines = invoice({ invoiceItems: '1|P-37|LID-31|3|6.00|Q-A|0\n2|P-37|LID-32|8|24.00|Q-B|0' });
const reformatted = invoice({ invoiceItems: '2 | P-37 | LID-32 | 8 | 24.00 | Q-B | 0\n1 | P-37 | LID-31 | 3 | 6.00 | Q-A | 0' });
assert.equal(revisions.compare(lines, reformatted).changes.length, 0);
assert.match(revisions.compare(lines, reformatted).formats[0].message, /row order/);
const altered = invoice({ invoiceItems: '1|P-37|LID-31|4|8.00|Q-A|0\n3|P-37|LID-33|6|27.00|Q-C|0' });
assert.deepEqual(revisions.compare(lines, altered).changes.map(item => item.message), [
  'Line 1 · Line subtotal · 6.00 → 8.00', 'Line 1 · Quantity · 3 → 4', 'Line 3 · LID-33 added', 'Line 2 · LID-32 removed'
]);
assert.equal(revisions.compare(lines, invoice({ invoiceItems: 'garbled' })).changes.length, 1);
console.log('Passed invoice line and field comparisons for equivalent prices, dates, units, changed terms and unreadable line breakdowns.');
