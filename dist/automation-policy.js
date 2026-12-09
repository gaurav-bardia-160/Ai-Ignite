(() => {
  'use strict';

  const core = globalThis.RelayImpact;
  const intake = globalThis.RelayIntake;
  const strong = 'Strong structure match';
  const supported = new Set(['order', 'quote', 'listing', 'packaging']);
  const financial = new Set(['invoice', 'payment']);
  const clearOcr = 90;
  const quantity = value => (core.integer(value) ?? 0) > 0;
  const present = value => typeof value === 'string' && value.trim().length > 0;
  const comparableAmount = value => (core.amount(value) ?? -1) >= 0;
  const clearLeadTime = value => {
    const days = String(value ?? '').match(/^(\d+)\s*(?:(?:business|working|calendar)\s+days?|days?)?$/i)?.[1];
    return days !== undefined && Number(days) <= 3660;
  };
  const validCurrency = fields => Boolean(core.declaredCurrency(fields));
  const sameFields = (left, right) => {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key]);
  };

  function validation({ type, fields }) {
    const reasons = [];
    const invalid = (condition, reason) => { if (condition) reasons.push(reason); };
    for (const field of ['date', 'due']) invalid(present(fields[field]) && core.date(fields[field]) === null, `${core.fieldLabels[field]} could not be read as a date.`);
    switch (type) {
      case 'order':
        invalid(!core.ref(fields.orderId) || !core.ref(fields.sku) || !present(fields.customer) || !quantity(fields.quantity), 'A purchase order, customer, SKU, and positive quantity are needed.');
        invalid(core.date(fields.due) === null, 'A valid needed-by date is needed.');
        invalid(present(fields.unitPrice) && (!comparableAmount(fields.unitPrice) || !validCurrency(fields)), 'Check the order price and currency.');
        invalid(present(fields.status) && !['new', 'open', 'pending', 'confirmed', 'draft', 'received'].includes(core.normalize(fields.status)), 'Review this order status before saving.');
        break;
      case 'quote':
        invalid(!core.ref(fields.quoteId) || !core.supplierKey(fields.supplier) || !core.ref(fields.orderId) || !core.ref(fields.sku), 'A quote number, supplier, purchase order, and SKU are needed.');
        invalid(core.integer(fields.available) === null, 'A whole available quantity is needed.');
        invalid(!comparableAmount(fields.unitPrice) || !comparableAmount(fields.fees) || !validCurrency(fields), 'Verify the quote price, fees, and explicit currency.');
        invalid(core.date(fields.date) === null || !clearLeadTime(fields.leadDays), 'A quote date and a clear lead time are needed.');
        invalid(present(fields.minQuantity) && (!quantity(fields.minQuantity) || core.integer(fields.minQuantity) > core.integer(fields.available)), 'Check the minimum order quantity against the quoted stock.');
        invalid(present(fields.validThrough) && (core.date(fields.validThrough) === null || core.date(fields.validThrough) < core.date(fields.date)), 'Verify the quote validity date.');
        invalid(present(fields.promisedDelivery) && (core.date(fields.promisedDelivery) === null || core.date(fields.promisedDelivery) < core.date(fields.date)), 'Verify the promised delivery date.');
        invalid(present(fields.status) && !['open', 'active', 'received', 'valid'].includes(core.normalize(fields.status)), 'Review this quote status before saving.');
        break;
      case 'listing':
        invalid(!core.ref(fields.sku) || !present(fields.title) || !['voltage', 'current', 'connector', 'width', 'weight', 'cable', 'pack', 'barcode', 'warning', 'country'].some(key => present(fields[key])), 'A listing needs a SKU, title, and at least one product attribute.');
        break;
      case 'packaging':
        invalid(!core.ref(fields.sku) || !/^(?:\d{8}|\d{12,14})$/.test(fields.barcode ?? '') || !['voltage', 'warning', 'country', 'pack', 'weight'].some(key => present(fields[key])), 'A proof needs a SKU, a clear barcode, and at least one packaging attribute.');
        break;
    }
    invalid(present(fields.pack) && !quantity(fields.pack), 'Check that the pack quantity is a positive whole number.');
    return reasons;
  }

  function evidence(entry, enabled) {
    const { input = {}, analysis = {} } = entry;
    const reasons = [];
    if (analysis.error) return [analysis.error];
    if (!analysis.candidates?.length) return ['No business records were extracted.'];
    if (input.truncated || analysis.truncated || entry.truncated || (input.text?.length ?? 0) > 1300000 || analysis.notes?.some(note => /^only the first\b/i.test(note))) {
      reasons.push('The source was only partly read. Split it into smaller inputs before using these rows.');
    }
    const image = /\.(?:png|jpg|jpeg|webp)$/i.test(input.name ?? '');
    if ((image || input.scannedPages || input.confidence !== undefined) && !(Number.isFinite(input.confidence) && input.confidence >= clearOcr)) {
      reasons.push('Compare the extracted text with the source because OCR confidence is low or unavailable.');
    }
    if (enabled && !reasons.length && supported.has(analysis.kind)) {
      const strongMatch = !input.forced && analysis.classification?.certainty === strong && analysis.kind === analysis.classification?.kind;
      const anonymous = strongMatch ? intake.inspect({ ...input, name: '', sheet: '' }) : null;
      if (anonymous?.classification?.certainty !== strong || anonymous.kind !== analysis.kind) reasons.push('The document structure does not independently establish its record type.');
    }
    return reasons;
  }

  function lineGroup({ type, fields }) {
    if (type === 'order' && core.ref(fields.orderId)) return `order:${core.ref(fields.orderId)}`;
    if (type === 'quote' && core.ref(fields.quoteId) && core.supplierKey(fields.supplier)) return `quote:${core.supplierKey(fields.supplier)}:${core.ref(fields.quoteId)}`;
    return '';
  }

  function route(analyses, existingRecords, { autoSave = false } = {}) {
    const enabled = autoSave === true;
    const current = new Map();
    const currentLines = new Set();
    const unidentified = new Set();
    const looseRef = (record, field) => {
      const value = core.ref(record.fields[field]);
      return value ? `${record.type}:${field}:${value}` : '';
    };
    for (const record of existingRecords) {
      current.set(record.id, record);
      current.set(record.identity ?? record.id, record);
      const group = lineGroup(record);
      if (group) currentLines.add(group);
      if (['listing', 'packaging'].includes(record.type) && !core.ref(record.fields.sku)) {
        for (const field of ['barcode', 'title']) {
          const reference = looseRef(record, field);
          if (reference) unidentified.add(reference);
        }
      }
    }

    const batches = analyses.map((entry, index) => ({ entry, index, reasons: evidence(entry, enabled), rows: [], unchanged: 0, saved: 0 }));
    const repeated = new Map();
    const manualLineGroups = new Set();
    const markGroup = row => { if (row.group && row.reasons.length) manualLineGroups.add(row.group); };
    for (const batch of batches) {
      for (const candidate of batch.entry.analysis?.candidates ?? []) {
        const record = candidate.record;
        const reasons = [...batch.reasons];
        const fieldsMissing = candidate.missing ?? (core.types[record.type] ? core.missing(record.type, record.fields) : []);
        const existing = current.get(record.identity ?? record.id) ?? current.get(record.id);
        const group = lineGroup(record);
        if (existing && !fieldsMissing.length && !reasons.length && sameFields(existing.fields, record.fields)) {
          batch.unchanged += 1;
          continue;
        }
        if (fieldsMissing.length) reasons.push(`Verify missing fields: ${fieldsMissing.map(key => core.fieldLabels[key] ?? key).join(', ')}.`);
        if (existing) reasons.push('A record with this reference already exists. A reviewer must decide whether to update it.');
        else if (group && currentLines.has(group)) reasons.push('This document adds a line to an existing order or quote. Verify the change.');
        if (!existing && ['listing', 'packaging'].includes(record.type) && ['barcode', 'title'].some(field => unidentified.has(looseRef(record, field)))) {
          reasons.push('This item resembles an existing record without a SKU. Check whether the records refer to the same item.');
        }
        if (financial.has(record.type)) reasons.push('Financial records require review.');
        else if (record.type === 'receipt') reasons.push('Goods receipts require a receiving review. Check the supplier, order line, and accepted and rejected counts against the inspection record.');
        else if (record.type === 'spec') reasons.push('Specifications require review and separate approval.');
        else if (!supported.has(record.type)) reasons.push('This record type requires review.');
        else reasons.push(...validation(record));
        if (!enabled) reasons.push('The import policy requires review of every new record.');
        const row = { batch, candidate, record, reasons, group, duplicates: [] };
        batch.rows.push(row);
        const id = record.identity ?? record.id;
        if (record.label && id) {
          if (!repeated.has(id)) repeated.set(id, []);
          repeated.get(id).push(row);
        }
        markGroup(row);
      }
    }

    for (const group of repeated.values()) {
      if (group.length < 2) continue;
      if (group.some(row => !sameFields(row.record.fields, group[0].record.fields))) {
        for (const row of group) {
          row.reasons.push('Sources in this batch disagree about this reference.');
          markGroup(row);
        }
        continue;
      }
      const possible = group.filter(row => !row.reasons.length);
      if (possible.length > 1) possible[0].duplicates.push(...possible.slice(1));
    }

    const ready = [];
    const review = [];
    for (const batch of batches) for (const row of batch.rows) {
      if (!row.reasons.length && manualLineGroups.has(row.group)) row.reasons.push('Another line of this order or quote needs review.');
      if (!row.reasons.length) ready.push(row);
    }
    const identicalCopies = new Set(ready.flatMap(row => row.duplicates));
    const automatic = ready.filter(row => !identicalCopies.has(row));
    const full = existingRecords.length + automatic.length > 3000;
    const save = [];
    for (const batch of batches) {
      const rows = [];
      for (const row of batch.rows) {
        if (!row.reasons.length && full) row.reasons.push('Saving this batch would exceed the workspace record limit.');
        if (row.reasons.length) rows.push({ ...row.candidate, automationReasons: [...new Set(row.reasons)] });
        else if (identicalCopies.has(row)) batch.unchanged += 1;
        else { save.push(row.record); batch.saved += 1; }
      }
      batch.review = rows.length || Number(Boolean(batch.reasons.length && !batch.rows.length && !batch.unchanged));
      if (batch.review) {
        const reasons = [...new Set([...batch.reasons, ...rows.flatMap(row => row.automationReasons)])];
        review.push({ ...batch.entry, analysis: { ...batch.entry.analysis, candidates: rows }, reasons });
      }
    }
    const outcomes = batches.map(({ index, saved, review: count, unchanged }) => ({ index, saved, review: count, unchanged }));
    return { save, review, unchanged: outcomes.reduce((sum, row) => sum + row.unchanged, 0), outcomes };
  }

  globalThis.RelayAutomationPolicy = Object.freeze({ route });
})();
