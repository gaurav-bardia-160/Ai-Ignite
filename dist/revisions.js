(() => {
  'use strict';
  const core = globalThis.RelayImpact;
  const money = new Set(['amount', 'total', 'subtotal', 'tax', 'unitPrice', 'fees']);
  const dates = new Set(['date', 'due', 'validThrough', 'promisedDelivery']);
  const quantities = new Set(['quantity', 'available', 'accepted', 'rejected', 'minQuantity', 'pack']);
  const measured = new Set(['voltage', 'current', 'width', 'weight', 'cable']);
  const references = new Set(['invoiceId', 'receiptId', 'orderId', 'quoteId', 'paymentId', 'sku']);
  const lineFields = ['orderId', 'sku', 'quantity', 'subtotal', 'quoteId', 'fees'];
  const group = { quantity: 1, accepted: 1, rejected: 1, available: 1, minQuantity: 1, status: 1, due: 1, validThrough: 1, promisedDelivery: 1 };
  const sameText = value => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
  const comparable = (parse, left, right) => parse(left) !== null && parse(left) === parse(right);

  function sameMeaning(key, left, right, previous, current) {
    if (left === right) return true;
    if (!left || !right) return false;
    if (money.has(key)) {
      const oldCurrency = core.declaredCurrency(previous), newCurrency = core.declaredCurrency(current);
      return oldCurrency !== null && oldCurrency === newCurrency && comparable(core.amount, left, right);
    }
    if (dates.has(key)) return comparable(core.date, left, right);
    if (quantities.has(key)) return comparable(core.integer, left, right);
    if (measured.has(key) && !/^[<>=≤≥]/u.test(left) && !/^[<>=≤≥]/u.test(right)) {
      return globalThis.RelayEngine.compareValue(left, right) && globalThis.RelayEngine.compareValue(right, left);
    }
    if (references.has(key)) return /^[a-z0-9 ./_\-]+$/i.test(left) && /^[a-z0-9 ./_\-]+$/i.test(right) &&
      Boolean(core.ref(left)) && core.ref(left) === core.ref(right);
    if (key === 'currency' || key === 'status') return sameText(left) === sameText(right);
    return left.trim().replace(/\s+/gu, ' ') === right.trim().replace(/\s+/gu, ' ');
  }

  function describeLines(before, after) {
    const previous = core.invoiceDetails(before), current = core.invoiceDetails(after);
    if (!previous.expanded || !current.expanded || previous.errors.length || current.errors.length) {
      return { changes: [{ key: 'invoiceItems', message: 'Invoice line breakdown changed. Check the complete breakdown against the source.' }], formats: [] };
    }
    const indexed = new Map(previous.rows.map(line => [core.ref(line.lineNumber), line]));
    const changes = [], formats = [];
    for (const entry of current.rows) {
      const number = core.ref(entry.lineNumber), old = indexed.get(number);
      if (!old) { changes.push({ key: 'invoiceItems', message: `Line ${entry.lineNumber} · ${entry.fields.sku} added` }); continue; }
      indexed.delete(number);
      for (const field of lineFields) {
        const label = field === 'subtotal' ? 'Line subtotal' : field === 'fees' ? 'Line freight' : core.fieldLabels[field];
        const oldValue = old.fields[field] || (field === 'fees' ? '0' : '');
        const value = entry.fields[field] || (field === 'fees' ? '0' : '');
        if (oldValue === value) continue;
        const message = `Line ${entry.lineNumber} · ${label} · ${oldValue || 'Empty'} → ${value || 'Empty'}`;
        (sameMeaning(field, oldValue, value, old.fields, entry.fields) ? formats : changes).push({ key: field, message });
      }
    }
    for (const line of indexed.values()) changes.push({ key: 'invoiceItems', message: `Line ${line.lineNumber} · ${line.fields.sku} removed` });
    if (!changes.length && !formats.length) formats.push({ key: 'invoiceItems', message: 'Invoice line values match. The layout or row order changed.' });
    return { changes, formats };
  }

  function compare(before, incoming) {
    const after = { ...incoming, fields: { ...before.fields, ...incoming.fields } };
    const changes = [], formats = [];
    for (const [key, value] of Object.entries(incoming.fields)) {
      const old = before.fields[key] ?? '';
      if (old === value) continue;
      if (key === 'invoiceItems') {
        const lines = describeLines(before, after);
        changes.push(...lines.changes);
        formats.push(...lines.formats);
        continue;
      }
      const entry = { key, message: `${core.fieldLabels[key]} · ${old || 'Empty'} → ${value || 'Empty'}` };
      (sameMeaning(key, old, value, before.fields, after.fields) ? formats : changes).push(entry);
    }
    const priority = key => money.has(key) || key === 'currency' ? 0 : group[key] ?? 2;
    changes.sort((a, b) => priority(a.key) - priority(b.key));
    return { changes, formats };
  }

  globalThis.RelayRevisions = Object.freeze({ compare });
})();
