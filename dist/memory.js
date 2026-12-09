(() => {
  'use strict';
  const impact = globalThis.RelayImpact;
  const blank = () => ({ schema: 6, version: 0, records: [], events: [], decisions: {}, reviewHistory: [] });
  let database;

  function currentWorkspace(file) {
    if (file.schema >= 6) return file;
    const accepted = record => Object.hasOwn(impact.types, record.type);
    const prune = record => ({ ...record, fields: Object.fromEntries(impact.types[record.type].fields.filter(key => Object.hasOwn(record.fields, key)).map(key => [key, record.fields[key]])) });
    const issueSupported = id => {
      const members = id.slice(id.indexOf(':') + 1).split('::');
      return members.every(member => Object.hasOwn(impact.types, member.split(':')[0]));
    };
    const previous = file.automation;
    const supportedTicket = item => !item.analysis?.kind || Object.hasOwn(impact.types, item.analysis.kind);
    const supportedPlan = item => item.id.startsWith('supplier:');
    const excluded = {
      records: file.records.filter(record => !accepted(record) || Object.keys(prune(record).fields).length !== Object.keys(record.fields).length),
      events: file.events.filter(event => event.record && (!accepted(event.record) || Object.keys(prune(event.record).fields).length !== Object.keys(event.record.fields).length)),
      decisions: Object.entries(file.decisions).filter(([id]) => !issueSupported(id)),
      reviewHistory: file.reviewHistory.filter(item => !issueSupported(item.id)),
      tickets: previous?.inbox?.filter(item => !supportedTicket(item)) ?? [],
      plans: previous?.planReviews?.filter(item => !supportedPlan(item)) ?? []
    };
    return { ...file, schema: 6, historyArchive: { ...file.historyArchive, ...excluded },
      records: file.records.filter(accepted).map(prune),
      events: file.events.filter(event => !event.record || accepted(event.record)).map(event => event.record ? { ...event, record: prune(event.record), changed: event.changed?.filter(key => impact.types[event.record.type].fields.includes(key)) } : event),
      decisions: Object.fromEntries(Object.entries(file.decisions).filter(([id]) => issueSupported(id))),
      reviewHistory: file.reviewHistory.filter(item => issueSupported(item.id)),
      ...(previous ? { automation: { ...previous, inbox: previous.inbox?.filter(supportedTicket) ?? [], planReviews: previous.planReviews?.filter(supportedPlan) ?? [] } } : {}) };
  }
  function open() {
    database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('relay-business-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('workspaces');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Close an older Relay tab, then reopen the workspace.'));
    });
    return database;
  }
  async function transaction(mode, key, apply) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('workspaces', mode);
      const store = tx.objectStore('workspaces');
      const request = store.get(key);
      let result, problem;
      request.onsuccess = () => {
        try {
          const saved = request.result ?? blank();
          const previous = key === 'work' ? currentWorkspace(saved) : saved;
          result = apply ? apply(previous) : previous;
          if (apply) store.put(result, key);
        } catch (error) { problem = error; tx.abort(); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () => reject(problem ?? tx.error ?? new Error('The local workspace could not be saved.'));
    });
  }
  const load = mode => transaction('readonly', mode);
  const write = (mode, apply) => transaction('readwrite', mode, apply);
  const sameFields = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => a[key] === b[key]);

  function save(state, records, { replace = false, timestamp = new Date().toISOString() } = {}) {
    const next = structuredClone(state);
    const current = new Map(next.records.map(record => [record.id, record]));
    const identities = new Map(next.records.map(record => [record.identity ?? record.id, record.id]));
    let changed = false;
    for (const incoming of records) {
      const byIdentity = identities.get(incoming.identity ?? incoming.id);
      const previous = replace ? current.get(incoming.id) : current.get(byIdentity ?? incoming.id);
      if (replace && byIdentity && previous && byIdentity !== previous.id) throw new Error('Another record already uses this reference.');
      const fields = previous && !replace ? { ...previous.fields, ...incoming.fields } : incoming.fields;
      if (impact.missing(incoming.type, fields).length) throw new Error('Fill in each required record field before saving.');
      if (previous && sameFields(previous.fields, fields)) continue;
      if (current.size >= 3000 && !previous) throw new Error('The prototype workspace supports up to 3,000 active business records.');
      const record = { ...incoming, id: previous?.id ?? incoming.id, fields, source: incoming.source || previous?.source || 'Manual entry',
        updated: timestamp, revision: (previous?.revision ?? 0) + 1, approved: false };
      current.set(record.id, record);
      if (previous) identities.delete(previous.identity ?? previous.id);
      identities.set(record.identity ?? record.id, record.id);
      next.events.push({ type: previous ? 'Revised' : 'Added', at: timestamp, id: record.id, record,
        changed: Object.keys(previous ? { ...previous.fields, ...fields } : fields).filter(key => previous?.fields[key] !== fields[key]) });
      changed = true;
    }
    if (!changed) return state;
    next.records = Array.from(current.values());
    next.version += 1;
    return next;
  }

  function approve(state, id, author, note) {
    const record = state.records.find(item => item.id === id && item.type === 'spec');
    if (!record || !author || !note) throw new Error('A reviewer and approval note are required.');
    if (record.approved) return state;
    const next = structuredClone(state);
    const approved = { ...record, approved: true, updated: new Date().toISOString() };
    next.records = next.records.map(item => item.id === id ? approved : item);
    next.events.push({ type: 'Approved specification', at: approved.updated, id, record: approved, author, note });
    next.version += 1;
    return next;
  }

  function decide(state, id, signature, status, author, note, expectedReview) {
    if (!author || !note || !['Confirmed', 'Dismissed', 'Action approved', 'Reopened'].includes(status)) throw new Error('Enter a reviewer and decision note.');
    const current = impact.assess(state.records, state.events, state.decisions, state.reviewHistory).issues.find(item => item.id === id);
    if (!current || current.signature !== signature) throw new Error('This finding changed. Review its latest evidence before recording a decision.');
    if (expectedReview !== undefined && expectedReview !== (current.decision?.at ?? '')) throw new Error('A review decision changed in another tab. Open the latest decision before continuing.');
    const next = structuredClone(state);
    const decision = { id, signature, status, author, note, at: new Date().toISOString(), kind: current.kind, title: current.title, supplier: current.supplier, evidence: current.evidence };
    next.reviewHistory.push(decision);
    if (status === 'Reopened') delete next.decisions[id];
    else next.decisions[id] = decision;
    next.version += 1;
    return next;
  }

  function effect(before, after, touched) {
    const earlier = impact.assess(before.records, before.events, before.decisions, before.reviewHistory);
    const later = impact.assess(after.records, after.events, after.decisions, after.reviewHistory);
    const ids = new Set([...touched, ...after.events.slice(before.events.length).map(event => event.id)]);
    const neighbours = new Set(ids);
    const direct = [...earlier.links, ...later.links].filter(link => ids.has(link.a) || ids.has(link.b));
    direct.forEach(link => { neighbours.add(link.a); neighbours.add(link.b); });
    for (const link of [...earlier.links, ...later.links]) if (neighbours.has(link.a) || neighbours.has(link.b)) {
      // Limit impact to two relationships from the revised record.
      if (direct.some(edge => edge.a === link.a || edge.b === link.a || edge.a === link.b || edge.b === link.b)) { neighbours.add(link.a); neighbours.add(link.b); }
    }
    const oldSignatures = new Map(earlier.issues.map(issue => [issue.id, issue.signature]));
    const newSignatures = new Map(later.issues.map(issue => [issue.id, issue.signature]));
    return { affected: after.records.filter(record => neighbours.has(record.id) && !ids.has(record.id)),
      raised: later.issues.filter(issue => oldSignatures.get(issue.id) !== issue.signature),
      cleared: earlier.issues.filter(issue => !newSignatures.has(issue.id)) };
  }

  function example({ team = false } = {}) {
    const now = new Date();
    const start = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const inDays = days => new Date(start + days * 864e5).toISOString().slice(0, 10);
    const today = inDays(0);
    const nextWeek = inDays(12);
    const kit = { orderId: 'PO-6031', sku: 'KIT-31', currency: 'INR' };
    const offer = { ...kit, date: today, validThrough: inDays(9), connector: 'M12', leadDays: '3 business days' };
    const rows = [
      ['order', { orderId: 'PO-6014', customer: 'Harbour Works', sku: 'RAIL-24', title: 'Workshop inspection rail', quantity: '6', unitPrice: '3400', due: nextWeek }],
      ['quote', { quoteId: 'Q-448', orderId: 'PO-6014', sku: 'RAIL-24', supplier: 'Peak Components', available: '5', unitPrice: '1550.50', fees: '300', leadDays: '16', date: today, voltage: '12 V DC' }],
      ['quote', { quoteId: 'Q-207', orderId: 'PO-6014', sku: 'RAIL-24', supplier: 'Coastline Supply', available: '9', unitPrice: '1695', fees: '150', leadDays: '4', date: today, voltage: '24 V DC' }],
      ['invoice', { invoiceId: 'PC-994', supplier: 'Peak Components', orderId: 'PO-6014', quoteId: 'Q-448', sku: 'RAIL-24', quantity: '6', subtotal: '10300', tax: '1854', total: '12154', date: today }],
      ['payment', { paymentId: 'BANK-84', invoiceId: 'PC-994', supplier: 'Peak Components', amount: '12154', status: 'Settled', date: today }],
      ['payment', { paymentId: 'BANK-87', invoiceId: 'PC-994', supplier: 'Peak Components', amount: '12154', status: 'Scheduled', date: today }],
      ['spec', { sku: 'RAIL-24', title: 'Workshop inspection rail', voltage: '24 V DC', pack: '1', barcode: '8901234567890' }],
      ['listing', { sku: 'RAIL-24', title: 'Workshop inspection rail', voltage: '24 V DC', pack: '2' }],
      ['packaging', { sku: 'RAIL-24', voltage: '12 V DC', pack: '1', barcode: '8901234567898' }],
      ['order', { ...kit, customer: 'Apex Assembly', title: 'Fixture connection kit', quantity: '10', unitPrice: '730', due: inDays(16) }],
      ['spec', { sku: kit.sku, connector: 'M12' }],
      ['quote', { ...offer, quoteId: 'Q-631', supplier: 'Mason Industrial', available: '6', minQuantity: '2', unitPrice: '400', fees: '75' }],
      ['quote', { ...offer, quoteId: 'Q-632', supplier: 'Tern Components', available: '4', minQuantity: '4', unitPrice: '415', fees: '55' }],
      ['quote', { ...offer, quoteId: 'Q-633', supplier: 'Beacon Supply', available: '14', minQuantity: '1', unitPrice: '465', fees: '100' }]
    ];
    if (team) {
      const line = { orderId: 'PO-9751', sku: 'CAP-50' };
      const supplier = { ...line, supplier: 'Indigo Moulding', currency: 'INR', date: today };
      rows.push(
        ['order', { ...line, customer: 'Summit Bottle Works', title: '50 mm closure', quantity: '10', unitPrice: '450', currency: 'INR', due: inDays(20) }],
        ['spec', { sku: line.sku, title: '50 mm closure', width: '50 mm' }],
        ['quote', { ...supplier, quoteId: 'IND-Q14', available: '15', unitPrice: '310', fees: '0', leadDays: '3', width: '5 cm', promisedDelivery: today }],
        ['receipt', { ...supplier, receiptId: 'GR-221', accepted: '8', rejected: '0', receiver: 'Mira Shah' }],
        ['invoice', { ...supplier, invoiceId: 'IND-831', quoteId: 'IND-Q14', quantity: '10', subtotal: '3100', tax: '0', total: '3100' }]
      );
      const multiline = { orderId: 'PO-9747', supplier: 'Lattice Components', currency: 'INR' };
      const collar = { ...multiline, sku: 'COL-40' }, ring = { ...multiline, sku: 'RNG-18' };
      rows.push(
        ['order', { ...collar, customer: 'Evergreen Fixtures', quantity: '20', unitPrice: '320', due: inDays(19) }],
        ['order', { ...ring, customer: 'Evergreen Fixtures', quantity: '15', unitPrice: '180', due: inDays(19) }],
        ['spec', { sku: collar.sku, title: 'Mounting collar', width: '40 mm' }],
        ['spec', { sku: ring.sku, title: 'Retaining ring', width: '18 mm' }],
        ['quote', { ...collar, quoteId: 'LAT-Q1', unitPrice: '200', fees: '50', date: inDays(-5), promisedDelivery: inDays(-2), width: '4 cm' }],
        ['quote', { ...ring, quoteId: 'LAT-Q2', unitPrice: '115', fees: '0', date: inDays(-5), promisedDelivery: inDays(-2), width: '18 mm' }],
        ['invoice', { ...multiline, invoiceId: 'LAT-104', date: today, subtotal: '2205', tax: '0', total: '2205',
          invoiceItems: '1 | PO-9747 | COL-40 | 8 | 1630 | LAT-Q1 | 30\n2 | PO-9747 | RNG-18 | 5 | 575 | LAT-Q2 | 0' }],
        ['receipt', { ...collar, receiptId: 'GR-400', accepted: '8', rejected: '1', date: inDays(-1) }]
      );
    }
    const values = rows.map(([kind, fields]) => impact.makeRecord(kind, fields, 'Example records'));
    let file = values.filter(record => record.type === 'spec').reduce((file, record) =>
      approve(file, record.id, 'Example reviewer', 'Approved reference copy for the demonstration.'), save(blank(), values));
    if (!team) return file;
    for (const quote of file.records.filter(record => ['IND-Q14', 'LAT-Q1', 'LAT-Q2'].includes(record.label))) {
      file = globalThis.RelayFirewall.approveQuote(file, quote.id, { revision: quote.revision, author: 'Sample buyer', note: 'Agreed supplier terms.' });
    }
    const mismatch = globalThis.RelayActions.build(file).find(row => row.issue.kind === 'receipt-billing-gap');
    file = globalThis.RelayActions.save(file, mismatch.id, { assignee: 'Mira Shah', due: today, status: 'To do',
      note: 'Verify the last two units with receiving.', revision: 0, evidence: mismatch.evidence });
    return globalThis.RelayHandover.save(file, { title: 'Closure delivery follow-up', author: 'Sample buyer', recipient: 'Mira Shah',
      notes: 'Check the final two accepted closures before approving the invoice.', issueIds: [mismatch.id] }, { id: 'sample-closure-handover' });
  }

  globalThis.RelayMemory = Object.freeze({ blank, load, write, save, approve, decide, effect, example });
})();
