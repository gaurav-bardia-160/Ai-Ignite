const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');

const port = process.env.RELAY_QA_PORT ?? '47876';
const url = `http://127.0.0.1:${port}/`;
const executable = process.argv[2] ?? join(__dirname, '../outputs/Relay-Automation-Offline.exe');

async function waitForApp(process) {
  for (let attempt = 0; attempt < 35; attempt += 1) {
    if (process.exitCode !== null) throw new Error(`Relay.exe exited with status ${process.exitCode}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(750) });
      if (response.ok && (await response.text()).includes('Relay · Operations')) return;
    } catch { /* Wait for the tray app to load its assets. */ }
    await delay(160);
  }
  throw new Error('Relay.exe did not start its local workspace.');
}

function start() { return spawn(executable, ['--no-browser', '--workspace-port', port], { windowsHide: true, stdio: 'ignore' }); }
async function stop(process) {
  if (process.exitCode !== null) return;
  const exited = once(process, 'exit');
  process.kill();
  await exited;
}

(async () => {
  let server = start();
  let browser;
  try {
    await waitForApp(server);
    const response = await fetch(url);
    assert.match(response.headers.get('content-security-policy'), /(?:^|; )connect-src 'self' http:\/\/127\.0\.0\.1:11434 blob: data:;/);
    assert.equal((await fetch(`${url}missing.html`)).status, 404);
    browser = await chromium.launch({ executablePath: process.env.RELAY_CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true });
    const external = [];
    await context.route('**/*', route => {
      const destination = route.request().url();
      if (destination.startsWith(url) || /^(?:blob|data):/.test(destination)) return route.continue();
      external.push(destination);
      return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', item => { if (item.type() === 'error' && /Content Security Policy/.test(item.text())) errors.push(item.text()); });
    await page.goto(url);
    await page.getByRole('heading', { name: 'Operations overview' }).waitFor();
    await page.getByRole('heading', { name: 'Needs attention' }).waitFor();
    await page.getByText('No reviews pending').waitFor();
    assert.equal(await page.locator('.tool-card').count(), 7);
    assert.equal(await page.getByText('Material recovery', { exact: true }).count(), 0);
    await page.screenshot({ path: join(__dirname, 'offline-desktop.png'), fullPage: true });
    await page.getByRole('button', { name: 'Finance', exact: true }).click();
    assert.equal(await page.locator('.tool-card').count(), 4);
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('duplicate');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Duplicate payments' }).waitFor();
    assert.equal(await page.getByLabel('Payment ledger', { exact: true }).inputValue(), '');
    await page.screenshot({ path: join(__dirname, 'offline-workbench.png'), fullPage: true });

    await page.goto(`${url}#orders`);
    const order = 'Customer: Meridian Works\nPO: PO-6001\nDeliver by: 15 Dec 2026\nRELAY-18 × 48';
    await page.getByLabel('Order message or document', { exact: true }).fill(order);
    await page.getByRole('button', { name: 'Extract order' }).click();
    await page.getByRole('button', { name: 'Save to case' }).click();
    await page.getByRole('button', { name: 'Use in quote comparison' }).click();
    assert.equal(await page.getByLabel('Units needed').inputValue(), '48');
    assert.equal(await page.getByLabel('Supplier quotations', { exact: true }).inputValue(), '');
    await page.getByLabel('Supplier quotations', { exact: true }).fill('Harbour Supply,30,450,0,3');
    await page.getByRole('button', { name: 'Compare quotes' }).click();
    await page.getByRole('button', { name: 'Save to case' }).click();
    await page.goto(`${url}#overview`);
    await page.locator('[data-queue-item="quotes"]').click();
    const quoted = page.locator('[data-case-row="quotes"]');
    await quoted.getByRole('textbox').fill('Requested a revised quote for the full order.');
    await quoted.getByRole('button', { name: 'Mark reviewed' }).click();
    await page.getByText('Requested a revised quote for the full order.').waitFor();
    console.log('Passed desktop layout, keyboard tool finder, blank inputs, working handoff, and review queue.');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export case report' }).click();
    assert.equal((await download).suggestedFilename(), 'relay-case-report.csv');
    await stop(server);
    server = start();
    await waitForApp(server);
    await page.reload();
    await page.locator('[data-case-row="quotes"] summary').click();
    await page.getByText('Requested a revised quote for the full order.').waitFor();
    assert.equal(await page.locator('.relationship .badge').filter({ hasText: 'Match' }).count(), 1);
    console.log('Passed saved case and review note persistence across a full Relay.exe restart.');

    await page.goto(`${url}#orders`);
    await page.getByLabel('Order message or document', { exact: true }).fill(order);
    await page.goto(`${url}#sample-case`);
    await page.getByRole('button', { name: 'Start walkthrough' }).click();
    const steps = ['Order extraction', 'Quote comparison', 'Compatibility check', 'Invoice extraction', 'Duplicate payments', 'Listing audit', 'Packaging inspection'];
    for (const [index, title] of steps.entries()) {
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Save to case', exact: true }).count(), 0);
      await page.getByRole('button', { name: index === steps.length - 1 ? 'Finish walkthrough' : 'Next check' }).click();
    }
    await page.getByText('Sample walkthrough complete.').waitFor();
    await page.goto(`${url}#orders`);
    assert.equal(await page.getByLabel('Order message or document', { exact: true }).inputValue(), order);
    console.log('Passed the seven-step walkthrough and verified sample isolation from working inputs.');

    const fixture = await context.newPage();
    await fixture.setContent('<div id="label" style="font:36px Arial;display:inline-block;background:white;padding:34px"><div>Model: LAMP-24</div><div>Voltage: 12 V DC</div><div>Pack quantity: 1</div><div>Barcode: 8901234567898</div><div>Warning: Indoor use only</div></div>');
    const image = await fixture.locator('#label').screenshot();
    await page.goto(`${url}#packaging`);
    await page.getByLabel('Approved packaging copy', { exact: true }).fill('Model: LAMP-24\nVoltage: 24 V DC\nPack quantity: 1\nBarcode: 8901234567890\nWarning: Indoor use only');
    await page.getByLabel('Import packaging print proof').setInputFiles({ name: 'label.png', mimeType: 'image/png', buffer: image });
    await page.getByText('label.png', { exact: true }).waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'Inspect packaging' }).click();
    await page.getByText('Barcode differs').waitFor();
    await fixture.setContent(`<div style="padding:12px"><img style="width:80%" src="data:image/png;base64,${image.toString('base64')}"></div>`);
    const pdf = await fixture.pdf({ format: 'A4' });
    await page.getByLabel('Import packaging print proof').setInputFiles({ name: 'label-scan.pdf', mimeType: 'application/pdf', buffer: pdf });
    await page.getByText('label-scan.pdf', { exact: true }).waitFor({ timeout: 20000 });
    await page.getByText(/OCR reading confidence · 1 scanned page/).waitFor();
    await page.getByRole('button', { name: 'Inspect packaging' }).click();
    await page.getByText('Voltage differs').waitFor();
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log('Passed image OCR, scanned-PDF OCR and CSV export with external network access blocked.');

    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(`${url}#overview`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(__dirname, 'offline-mobile.png'), fullPage: true });
    const menuToggle = page.getByRole('button', { name: 'Open menu' });
    await menuToggle.click();
    assert(await page.getByRole('dialog', { name: 'Workspace navigation' }).isVisible());
    assert(await page.evaluate(() => document.getElementById('workspace').inert));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'drawer-close');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'menu-toggle');
    assert.equal(await menuToggle.getAttribute('aria-expanded'), 'false');
    await menuToggle.click();
    await page.mouse.click(315, 200);
    assert.equal(await menuToggle.getAttribute('aria-expanded'), 'false');
    await menuToggle.click();
    await page.getByRole('navigation', { name: 'Workspace pages' }).getByRole('link', { name: 'Case workspace' }).click();
    await page.getByRole('heading', { name: 'Case workspace' }).waitFor();
    assert.equal(await menuToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log('Passed 320 px layout and drawer focus, Escape, backdrop and navigation.');
  } finally {
    await browser?.close();
    await stop(server);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
