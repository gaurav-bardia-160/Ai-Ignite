const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');

for (const file of ['engine', 'impact', 'intake', 'memory']) require(`../dist/${file}.js`);
const core = globalThis.RelayImpact, memory = globalThis.RelayMemory, intake = globalThis.RelayIntake;
const example = memory.example();
const view = state => core.assess(state.records, state.events, state.decisions, state.reviewHistory);
const payment = view(example).issues.find(item => item.kind === 'pending-excess');
assert.equal(payment.exposure.cents, 1215400);
assert.equal(payment.certainty, 'Projected');
const prior = { ...example, reviewHistory: [{ id: 'previous-invoice', kind: 'pending-excess', supplier: 'Peak Components Pvt. Ltd.', status: 'Confirmed' }] };
assert(view(prior).issues.find(item => item.id === payment.id).action.includes('1 previously confirmed occurrence'));
const spec = example.records.find(record => record.type === 'spec');
const revised = core.makeRecord('spec', { ...spec.fields, voltage: '12 V DC', barcode: '8901234567898' }, 'Independent revision');
const drafted = memory.save(example, [revised]);
assert.equal(view(drafted).specsBySku.get('rail24').fields.voltage, '24 V DC');
assert(view(drafted).issues.some(item => item.kind === 'spec-packaging'));
const accepted = memory.approve(drafted, revised.id, 'M. Patel', 'Checked revised voltage with engineering.');
assert(!view(accepted).issues.some(item => item.kind === 'spec-packaging'));
assert(memory.effect(drafted, accepted, [spec.id]).affected.some(record => record.type === 'order'));
assert.equal(core.amount('₹ 1,20,045.53'), 12004553);
assert.equal(core.amount('123.123'), null);
const quote = example.records.filter(record => record.type === 'quote');
const scenario = core.scenario(example.records.find(record => record.type === 'order'), quote[0], quote[1], 6, new Date().toISOString().slice(0, 10));
assert.equal(scenario.difference.cents, 71700);
assert.equal(scenario.quote.shortage, 1);
const onFriday = { ...quote[0], fields: { ...quote[0].fields, leadDays: '1 business day' } };
const dueSunday = { fields: { due: '2026-12-06' } };
assert.equal(core.scenario(dueSunday, onFriday, quote[1], 6, '2026-12-04').quote.daysLate, 1);
const exact = intake.inspect({ name: 'invoice export', text: 'Invoice no: BL-792\nVendor: Dune Fasteners\nTaxable amount: 678.99\nTax: 81.48\nAmount due: 760.47' });
assert.equal(exact.kind, 'invoice');
assert.equal(exact.candidates[0].record.fields.total, '760.47');
const sparse = intake.inspect({ name: 'Unknown note', text: 'An envelope was left beside the loading dock.' });
assert.equal(sparse.classification.certainty, 'Review classification');
console.log('Passed exact-cent calculations, human approval gates, propagation and ambiguous classification.');

const port = '47875';
const url = `http://127.0.0.1:${port}/`;
const app = process.argv[2] ?? join(__dirname, '../outputs/Relay-Automation-Offline.exe');
function start() { return spawn(app, ['--no-browser', '--workspace-port', port], { stdio: 'ignore', windowsHide: true }); }
async function ready(process) {
  for (let attempt = 0; attempt < 35; attempt += 1) {
    if (process.exitCode !== null) throw new Error(`Relay stopped with code ${process.exitCode}.`);
    try { if ((await fetch(url, { signal: AbortSignal.timeout(550) })).ok) return; } catch { /* Wait for loopback. */ }
    await delay(150);
  }
  throw new Error('The test instance did not start.');
}
async function stop(process) { if (process.exitCode === null) { const exit = once(process, 'exit'); process.kill(); await exit; } }

(async () => {
  let server = start(), browser;
  let page;
  try {
    await ready(server);
    browser = await chromium.launch({ executablePath: process.env.RELAY_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true });
    const unexpected = [];
    await context.route('**/*', route => route.request().url().startsWith(url) || /^(?:blob|data):/.test(route.request().url()) ? route.continue() : (unexpected.push(route.request().url()), route.abort()));
    page = await context.newPage();
    page.setDefaultTimeout(9500);
    page.on('pageerror', error => unexpected.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && /content security policy/i.test(message.text())) unexpected.push(message.text()); });

    await page.goto(`${url}#impact`);
    await page.getByRole('heading', { name: 'Resolution workspace' }).waitFor();
    await page.getByRole('button', { name: 'Try a linked example' }).click();
    await page.getByText('Scheduled payments could exceed the invoice', { exact: true }).waitFor();
    await page.screenshot({ path: join(__dirname, 'platform-impact.png'), fullPage: true });
    await page.goto(`${url}#planning`);
    await page.getByRole('button', { name: 'Compare scenarios' }).click();
    await page.getByText('₹717 more for the alternative', { exact: true }).waitFor();
    await page.getByRole('columnheader', { name: 'Estimated contribution' }).waitFor();
    await page.getByRole('cell', { name: '₹10,797', exact: true }).waitFor();
    await page.goto(`${url}#desk`);
    await page.getByRole('heading', { name: 'Order desk', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Invoice and settlement totals' }).waitFor();
    await page.screenshot({ path: join(__dirname, 'order-desk.png'), fullPage: true });
    const brief = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export order brief' }).click();
    assert.equal((await brief).suggestedFilename(), 'relay-order-brief.csv');
    await page.locator('.auto-queue-row').filter({ hasText: 'Scheduled payments could exceed' }).getByRole('button', { name: 'Open finding' }).click();
    await page.locator('details[open]').getByText('Scheduled payments could exceed the invoice', { exact: true }).waitFor();
    await page.screenshot({ path: join(__dirname, 'platform-planning.png'), fullPage: true });
    await page.getByRole('button', { name: 'Return to working records' }).click();

    await page.goto(`${url}#intake`);
    await page.getByLabel('Paste text').fill('Bill issued to Assembly Desk\nInvoice no: BL-792\nVendor: Dune Fasteners\nTaxable amount: 678.99\nTax: 81.48\nAmount due: 760.47');
    await page.getByRole('button', { name: 'Analyse text' }).click();
    await page.locator('.stage-row').filter({ hasText: 'BL-792' }).waitFor();
    await page.getByLabel('Choose business files').setInputFiles(join(__dirname, 'business-unseen.xlsx'));
    await page.getByText('business-unseen.xlsx · Transfers', { exact: true }).waitFor();
    await page.getByText('business-unseen.xlsx · Customer Orders', { exact: true }).waitFor();
    await page.getByText('Projected impact of this import').waitFor();
    await page.getByRole('button', { name: 'Save 4 reviewed records' }).click();
    const payment = page.locator('.issue').filter({ hasText: 'Recorded payments exceed the invoice' });
    await payment.locator('summary').click();
    assert((await payment.innerText()).includes('₹760.47'));
    assert((await payment.innerText()).includes('₹1,520.94'));
    await payment.getByLabel('Reviewer', { exact: true }).fill('D. Clarke');
    await payment.getByLabel('Decision note').fill('Verified both transfers against the ledger. Escalated for reconciliation.');
    await payment.getByRole('button', { name: 'Save decision' }).click();
    await page.getByText('Confirmed by D. Clarke').waitFor();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export findings' }).click();
    assert.equal((await download).suggestedFilename(), 'relay-business-findings.csv');
    await stop(server);
    server = start(); await ready(server); await page.reload();
    await page.getByRole('button', { name: 'Reviewed', exact: true }).click();
    await page.locator('.issue').filter({ hasText: 'Recorded payments exceed the invoice' }).locator('summary').click();
    await page.getByText('Confirmed by D. Clarke').waitFor();
    console.log('Passed unseen XLSX and text import, payment reconciliation, human review, CSV export and persistence after restart.');

    await page.goto(`${url}#records`);
    await page.getByRole('link', { name: 'XFER-872', exact: true }).click();
    await page.getByRole('button', { name: 'Edit record' }).click();
    await page.getByLabel('Status', { exact: true }).fill('Reversed');
    await page.getByRole('button', { name: 'Save and check impact' }).click();
    await page.getByText('Latest change impact').waitFor();
    await page.getByText(/Cleared after the change: Recorded payments exceed the invoice/).waitFor();
    await page.goto(`${url}#invoice`);
    await page.getByLabel('Invoice document', { exact: true }).fill('Supplier: Box River\nInvoice number: BX-614\nInvoice date: 2026-12-04\nSubtotal: 200\nTax: 36\nTotal: 236');
    await page.getByRole('button', { name: 'Extract and validate' }).click();
    await page.getByRole('button', { name: 'Add to business records' }).click();
    await page.getByRole('button', { name: 'Save 1 reviewed record' }).click();
    await page.locator('main').getByText('1 reviewed record(s) processed.', { exact: true }).waitFor();
    await page.goto(`${url}#records`);
    await page.getByRole('link', { name: 'BX-614', exact: true }).click();
    await page.getByRole('button', { name: 'Open tool' }).click();
    assert((await page.getByLabel('Invoice document', { exact: true }).inputValue()).includes('Invoice number: BX-614'));
    await page.getByRole('button', { name: 'Extract and validate' }).click();
    await page.getByText('Amounts reconcile', { exact: true }).waitFor();
    assert.equal(await page.getByText('Invoice date is missing', { exact: true }).count(), 0);
    await page.goto(`${url}#intake`);
    await page.getByLabel('Paste text').fill('Invoice no: BX-614\nSupplier: Box River\nInvoice date: 2026-12-04\nSubtotal: 200\nTax: 40\nTotal: 240');
    await page.getByRole('button', { name: 'Analyse text' }).click();
    await page.locator('.stage-row summary').filter({ hasText: 'BX-614' }).click();
    await page.getByText('Invoice total · 236 → 240', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Clear inbox' }).click();
    console.log('Passed changed-record impact and two-way connection to the existing invoice tool.');

    const art = await context.newPage();
    await art.setContent('<div id="label" style="font:32px Arial;display:inline-block;background:white;padding:30px">PACKAGING PROOF<br>SKU: BOX-32<br>Barcode: 8901234567898<br>Warning: Store dry<br>Pack quantity: 3</div>');
    const image = await art.locator('#label').screenshot();
    await page.goto(`${url}#intake`);
    await page.getByLabel('Choose business files').setInputFiles({ name: 'carton.png', mimeType: 'image/png', buffer: image });
    await page.getByText(/OCR engine reported/).waitFor({ timeout: 20000 });
    await page.locator('.stage-row').filter({ hasText: 'BOX-32' }).waitFor();
    assert.equal(await page.locator('[data-intake-type]').inputValue(), 'packaging');
    await page.getByRole('button', { name: 'Save 1 reviewed record' }).click();
    await page.getByRole('heading', { name: 'Resolution workspace' }).waitFor();
    await page.setViewportSize({ width: 390, height: 850 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const migration = await page.evaluate(async () => {
      const memory = globalThis.RelayMemory;
      const previous = await memory.load('work');
      const inactive = { id: 'disabled:old', type: 'disabled', fields: {}, label: 'Retired module input' };
      await memory.write('work', () => ({ ...previous, schema: 5, records: [...previous.records, inactive] }));
      const migrated = await memory.load('work');
      return { saved: migrated.records.length, expected: previous.records.length, archived: migrated.historyArchive.records.some(record => record.id === inactive.id) };
    });
    assert.equal(migration.saved, migration.expected);
    assert(migration.archived);
    assert.deepEqual(unexpected, []);
    console.log('Passed offline photo classification, supplier scenarios, order brief export, linked findings, and mobile viewport.');
  } catch (error) {
    if (page) {
      console.error((await page.locator('main').innerText().catch(() => '')).slice(0, 3000));
      await page.screenshot({ path: join(__dirname, 'platform-failure.png'), fullPage: true }).catch(() => {});
    }
    throw error;
  } finally { await browser?.close(); await stop(server); }
})().catch(error => { console.error(error); process.exitCode = 1; });
