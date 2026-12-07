(() => {
  'use strict';

  const supportedExtensions = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'xlsx', 'csv', 'tsv', 'txt']);
  const maxFileBytes = 15 * 1024 * 1024;
  const maxBatchBytes = maxFileBytes * 4;
  const cacheLifetime = 2 * 60 * 1000;
  const caches = new WeakMap();

  function supportedName(name) {
    if (!name || name.startsWith('.') || name.startsWith('~$')) return false;
    return supportedExtensions.has(name.split('.').at(-1).toLowerCase());
  }

  async function pickFolder() {
    if (typeof globalThis.showDirectoryPicker !== 'function') {
      throw new Error('Folder monitoring requires a browser with local folder access. You can still import individual files.');
    }
    try {
      return await globalThis.showDirectoryPicker({ id: 'relay-intake', mode: 'read' });
    } catch (error) {
      if (error.name === 'AbortError') return null;
      throw error;
    }
  }

  async function permission(handle, request = false) {
    if (handle?.kind !== 'directory' || typeof handle.queryPermission !== 'function') return 'unavailable';
    const options = { mode: 'read' };
    const current = await handle.queryPermission(options);
    if (request && current !== 'granted' && typeof handle.requestPermission === 'function') return handle.requestPermission(options);
    return current;
  }

  async function digest(file) {
    const bytes = await file.arrayBuffer();
    const checksum = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(checksum), value => value.toString(16).padStart(2, '0')).join('');
  }

  function status(file) {
    return { name: file.name, size: file.size, lastModified: file.lastModified };
  }

  function sameVersion(a, b) {
    return a.size === b.size && a.lastModified === b.lastModified;
  }

  async function scan(handle, { seen = new Set(), signal, limit = 12, quietMs = 1500 } = {}) {
    signal?.throwIfAborted();
    if (await permission(handle) !== 'granted') throw new Error('Allow read access to the selected folder to resume monitoring.');
    const cache = caches.get(handle) ?? new Map();
    caches.set(handle, cache);
    if (cache.size > 3000) cache.clear();
    const known = new Set(seen);
    const result = { files: [], errors: [], pending: 0, duplicates: 0, ignored: 0, more: false };
    const batchLimit = Math.max(1, Math.min(25, Number.isInteger(limit) ? limit : 12));
    let bytesRead = 0;

    for await (const entry of handle.values()) {
      signal?.throwIfAborted();
      if (entry.kind !== 'file' || !supportedName(entry.name)) {
        result.ignored += 1;
        continue;
      }

      let file;
      try {
        file = await entry.getFile();
        const now = Date.now();
        const age = now - file.lastModified;
        if (!file.size || (age >= -quietMs && age < quietMs)) {
          result.pending += 1;
          continue;
        }
        if (file.size > maxFileBytes) {
          result.errors.push({ ...status(file), message: 'The workspace accepts files up to 15 MB.' });
          continue;
        }

        const saved = cache.get(entry.name);
        if (saved && now - saved.checkedAt < cacheLifetime && sameVersion(file, saved) && known.has(saved.hash)) {
          result.duplicates += 1;
          continue;
        }
        if (result.files.length >= batchLimit || bytesRead + file.size > maxBatchBytes) {
          result.more = true;
          break;
        }
        const hash = await digest(file);
        bytesRead += file.size;
        const latest = await entry.getFile();
        if (!sameVersion(file, latest)) {
          result.pending += 1;
          continue;
        }
        signal?.throwIfAborted();
        const metadata = { ...status(latest), hash };
        cache.set(entry.name, { ...metadata, checkedAt: now });
        if (known.has(hash)) result.duplicates += 1;
        else {
          known.add(hash);
          result.files.push({ ...metadata, file: latest });
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (error.name === 'NotFoundError' || error.name === 'NotReadableError') result.pending += 1;
        else result.errors.push({ name: entry.name, ...(file ? status(file) : {}), message: error.message || 'The file could not be read.' });
      }
    }

    signal?.throwIfAborted();
    return result;
  }

  globalThis.RelayAutomationFiles = Object.freeze({
    get supported() { return typeof globalThis.showDirectoryPicker === 'function'; },
    pickFolder,
    permission,
    scan
  });
})();
