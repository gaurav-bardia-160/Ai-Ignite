const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');

const port = '47879';
const url = `http://127.0.0.1:${port}/`;
const executable = process.argv[2] ?? join(__dirname, '../outputs/Relay-Automation-Offline.exe');
const today = new Date().toISOString().slice(0, 10);
const due = new Date(Date.now() + 12 * 864e5).toISOString().slice(0, 10);
const orderColumns = 'Purchase Order,Customer,SKU,Quantity,Needed By,Currency';
const order = `${orderColumns}\nPO-K9001,Firefly Workshop,PLT-620,4,${due},INR`;
const invoice = 'Invoice number,Vendor,Subtotal,Tax,Total,Currency\nVF-620,Firefly Supply,300.00,54.00,354.00,INR';
const quote = `Quote number,Purchase order,SKU,Supplier,Available quantity,Unit price,Freight and fees,Lead days,Document date,Currency\nQU-622,PO-K9001,PLT-620,Harbour Foundry,10,90.25,75,3,${today},INR`;
const folderOrder = `${orderColumns}\nPO-K9200,Firefly Workshop,PLT-621,2,${due},INR`;
const laterOrder = `${orderColumns}\nPO-K9201,Firefly Workshop,PLT-622,3,${due},INR`;
const asFile = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

function start() { return spawn(executable, ['--no-browser', '--workspace-port', port], { windowsHide: true, stdio: 'ignore' }); }
async function stop(process) { if (process.exitCode === null) { const done = once(process, 'exit'); process.kill(); await done; } }
async function ready(process) {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    if (process.exitCode !== null) throw new Error(`Relay stopped with code ${process.exitCode}.`);
    try { if ((await fetch(url, { signal: AbortSignal.timeout(650) })).ok) return; } catch { /* Starting. */ }
    await delay(160);
  }
  throw new Error('Relay did not start.');
}

(async () => {
  let server = start(), browser, page;
  try {
    await ready(server);
    browser = await chromium.launch({ executablePath: process.env.RELAY_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
    // Use a Chromium file system handle in place of the native chooser. This keeps permission,
    // enumeration, file data, timer, and IndexedDB paths real while making the test repeatable.
    await context.addInitScript(() => {
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Relay intake test', { create: true });
    });
    const unexpected = [];
    await context.route('**/*', request => request.request().url().startsWith(url) || /^(?:blob|data):/.test(request.request().url())
      ? request.continue() : (unexpected.push(request.request().url()), request.abort()));
    page = await context.newPage(); page.setDefaultTimeout(12000);
    page.on('pageerror', error => unexpected.push(error.message));
    await page.goto(`${url}#automation`);
    await page.getByRole('heading', { name: 'Automation', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Try an example' }).click();
    await page.locator('.auto-plan').filter({ hasText: 'Coastline Supply' }).locator('summary').click();
    await page.getByText('₹10,320 delivered · 6 units · estimated within due date').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Record decision' }).count(), 0);
    await page.getByRole('button', { name: 'Show working records' }).click();
    await page.getByLabel('Save clear new routine records automatically').check();
    await page.waitForFunction(async () => (await globalThis.RelayMemory.load('work')).automation?.autoSave === true);

    const audit = page.locator('.business-panel').filter({ has: page.getByRole('heading', { name: 'Recent runs' }) });
    const invoiceTicket = page.locator('.auto-queue-row').filter({ hasText: 'VF-620' });
    await page.getByLabel('Process a file batch').setInputFiles([asFile('fresh-order.csv', order), asFile('finance.csv', invoice)]);
    await invoiceTicket.getByText('Financial records require review.', { exact: false }).waitFor();
    const row = audit.locator('tbody tr').first();
    assert.deepEqual((await row.locator('td').allTextContents()).slice(2), ['1', '1', '0', '0']);
    await page.getByLabel('Process a file batch').setInputFiles(asFile('order-copy.csv', order));
    await audit.locator('tbody tr').nth(1).waitFor();
    assert.deepEqual((await audit.locator('tbody tr').first().locator('td').allTextContents()).slice(2), ['0', '0', '1', '0']);
    assert.equal(await invoiceTicket.count(), 1);
    console.log('Passed autonomous new-record saving, finance approval gate, content deduplication, and audit counts.');

    const conflictA = `${orderColumns}\nPO-CLASH,Firefly Workshop,PLT-621,4,${due},INR`;
    const conflictB = `${orderColumns}\nPO-CLASH,Firefly Workshop,PLT-621,5,${due},INR`;
    await page.getByLabel('Process a file batch').setInputFiles([asFile('conflict-a.csv', conflictA), asFile('conflict-b.csv', conflictB)]);
    const conflicts = page.locator('.auto-queue-row').filter({ hasText: 'PO-CLASH' });
    await conflicts.nth(1).waitFor();
    assert.equal(await conflicts.count(), 2);
    await conflicts.first().getByText(/Sources in this batch disagree/).waitFor();
    assert.deepEqual((await audit.locator('tbody tr').first().locator('td').allTextContents()).slice(2), ['0', '2', '0', '0']);
    console.log('Passed atomic conflict preflight across two separate files.');

    await invoiceTicket.getByRole('button', { name: 'Review import' }).click();
    await page.getByRole('heading', { name: 'Universal import' }).waitFor();
    await page.getByRole('button', { name: 'Save 1 reviewed record' }).click();
    await page.locator('main').getByText('1 reviewed record(s) processed.', { exact: true }).waitFor();
    await page.goto(`${url}#automation`);
    await page.getByLabel('Process a file batch').setInputFiles(asFile('accepted-supplier.csv', quote));
    const planned = page.locator('.auto-plan').filter({ hasText: 'Harbour Foundry' });
    await planned.locator('summary').click();
    await planned.getByLabel('Reviewer', { exact: true }).fill('M. Costa');
    await planned.getByLabel('Decision note', { exact: true }).fill('Shortlist this supplier and confirm the engineering specification.');
    await planned.getByRole('button', { name: 'Record decision' }).click();
    await planned.getByText('Approved by M. Costa').waitFor();
    await page.screenshot({ path: join(__dirname, 'automation-desktop.png'), fullPage: true });
    await stop(server); server = start(); await ready(server); await page.reload();
    await page.getByRole('heading', { name: 'Automation', exact: true }).waitFor();
    await page.locator('.auto-plan').filter({ hasText: 'Harbour Foundry' }).locator('summary').click();
    await page.getByText('Approved by M. Costa', { exact: true }).waitFor();
    assert.equal(await invoiceTicket.count(), 0);
    assert.equal(await conflicts.count(), 2);
    assert(await page.getByLabel('Save clear new routine records automatically').isChecked());
    console.log('Passed human import review, supplier proposal approval, and queue/policy/approval persistence after restart.');

    const addToFolder = (name, contents) => page.evaluate(async ({ name, contents }) => {
      const directory = await window.showDirectoryPicker();
      const file = await directory.getFileHandle(name, { create: true });
      const writer = await file.createWritable();
      await writer.write(contents); await writer.close();
    }, { name, contents });
    await addToFolder('order-first.csv', folderOrder);
    await delay(1650);
    await page.getByRole('button', { name: 'Choose folder' }).click();
    await page.getByText('Watching', { exact: true }).waitFor();
    const watches = audit.locator('tbody tr').filter({ hasText: 'Folder watch' });
    await watches.first().waitFor();
    assert.deepEqual((await audit.locator('tbody tr').first().locator('td').allTextContents()).slice(2), ['1', '0', '0', '0']);
    await addToFolder('order-next.csv', laterOrder);
    await watches.nth(1).waitFor({ timeout: 40000 });
    assert.deepEqual((await audit.locator('tbody tr').first().locator('td').allTextContents()).slice(2), ['1', '0', '1', '0']);
    assert.equal(await page.evaluate(async () => {
      const directory = await window.showDirectoryPicker();
      return (await (await directory.getFileHandle('order-next.csv')).getFile()).text();
    }), laterOrder);
    await page.getByRole('button', { name: 'Pause watch' }).click();
    await page.getByText('Paused', { exact: true }).waitFor();
    await page.reload();
    await page.getByText('Paused', { exact: true }).waitFor();
    await page.getByText('Relay intake test', { exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 850 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(unexpected, []);
    console.log('Passed repeated unattended folder scans, read-only source handling, pause, mobile layout, and offline network isolation.');
  } catch (error) {
    if (page) {
      console.error((await page.locator('main').innerText().catch(() => '')).slice(0, 5200));
      await page.screenshot({ path: join(__dirname, 'automation-failure.png'), fullPage: true }).catch(() => {});
    }
    throw error;
  } finally { await browser?.close(); await stop(server); }
})().catch(error => { console.error(error); process.exitCode = 1; });
