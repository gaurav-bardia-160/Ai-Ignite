const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
require('../dist/automation-files.js');

const files = globalThis.RelayAutomationFiles;
const settledAt = Date.now() - 10_000;

function entry(name, data, lastModified = settledAt) {
  return { kind: 'file', name, getFile: async () => new File([data], name, { lastModified }) };
}

function folder(entries, grant = 'granted') {
  return {
    kind: 'directory',
    async queryPermission(options) { assert.deepEqual(options, { mode: 'read' }); return grant; },
    async requestPermission(options) { assert.deepEqual(options, { mode: 'read' }); return 'granted'; },
    async *values() { yield* entries; }
  };
}

(async () => {
  assert.equal(files.supported, false);
  await assert.rejects(() => files.pickFolder(), /Folder monitoring requires/);
  const chosen = folder([]);
  globalThis.showDirectoryPicker = async options => {
    assert.deepEqual(options, { id: 'relay-intake', mode: 'read' });
    return chosen;
  };
  assert.equal(files.supported, true);
  assert.equal(await files.pickFolder(), chosen);
  globalThis.showDirectoryPicker = async () => { throw new DOMException('Cancelled', 'AbortError'); };
  assert.equal(await files.pickFolder(), null);
  delete globalThis.showDirectoryPicker;

  assert.equal(await files.permission(null), 'unavailable');
  assert.equal(await files.permission(folder([], 'prompt')), 'prompt');
  assert.equal(await files.permission(folder([], 'prompt'), true), 'granted');
  await assert.rejects(() => files.scan(folder([], 'denied')), /Allow read access/);

  const sources = folder([
    entry('orders.CSV', 'order,5'),
    entry('orders copy.csv', 'order,5'),
    entry('specs.txt', 'spec'),
    entry('~$in-progress.xlsx', 'locking file'),
    entry('.private.txt', 'hidden file'),
    entry('archive.zip', 'unsupported'),
    entry('recent.csv', 'still writing', Date.now()),
    entry('empty.txt', ''),
    { kind: 'directory', name: 'Subfolder' }
  ]);
  const first = await files.scan(sources, { limit: 1 });
  assert.equal(first.files.length, 1);
  assert.equal(first.files[0].name, 'orders.CSV');
  assert.equal(first.files[0].hash, createHash('sha256').update('order,5').digest('hex'));
  assert.equal(await first.files[0].file.text(), 'order,5');
  assert.equal(first.more, true);

  const second = await files.scan(sources, { seen: new Set([first.files[0].hash]) });
  assert.deepEqual(second.files.map(item => item.name), ['specs.txt']);
  assert.equal(second.duplicates, 2);
  assert.equal(second.pending, 2);
  assert.equal(second.ignored, 4);
  assert.equal(second.more, false);

  let reads = 0;
  const changing = { kind: 'file', name: 'changed.txt', getFile: async () => {
    reads += 1;
    return new File([reads === 1 ? 'first' : 'second'], 'changed.txt', { lastModified: settledAt + reads });
  } };
  const tooBig = entry('large.pdf', new Uint8Array(15 * 1024 * 1024 + 1));
  const blocked = { kind: 'file', name: 'unreadable.xlsx', getFile: async () => { throw new Error('Access denied'); } };
  const unstable = await files.scan(folder([changing, tooBig, blocked]));
  assert.equal(unstable.files.length, 0);
  assert.equal(unstable.pending, 1);
  assert.deepEqual(unstable.errors.map(error => error.name), ['large.pdf', 'unreadable.xlsx']);

  const abort = new AbortController();
  const aborting = { kind: 'file', name: 'abort.txt', getFile: async () => {
    abort.abort();
    return new File(['data'], 'abort.txt', { lastModified: settledAt });
  } };
  await assert.rejects(() => files.scan(folder([aborting]), { signal: abort.signal }), { name: 'AbortError' });
  console.log('Folder helper passed permission, cancellation, batch, cross-scan deduplication, file stability, and size tests.');
})().catch(error => { console.error(error); process.exitCode = 1; });
