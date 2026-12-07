(() => {
  'use strict';

  const storageKey = 'relay-cases-v2';
  const checks = ['orders', 'quotes', 'compatibility', 'invoice', 'duplicate', 'listing', 'packaging'];
  const relationships = {
    'order-invoice': ['orders', 'invoice'], 'order-quote': ['orders', 'quotes'], 'invoice-duplicate': ['invoice', 'duplicate']
  };
  const blank = () => ({ entries: {}, reviews: {} });
  const trim = value => String(value ?? '').slice(0, 700);
  const key = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

  function read() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      return { work: saved?.work?.entries && saved?.work?.reviews ? saved.work : blank(),
        sample: saved?.sample?.entries && saved?.sample?.reviews ? saved.sample : blank() };
    } catch { return { work: blank(), sample: blank() }; }
  }

  function persist(state) {
    try { localStorage.setItem(storageKey, JSON.stringify(state)); return true; }
    catch { return false; }
  }

  function save(file, id, output, linked = {}) {
    const entry = {
      title: trim(output.title), summary: trim(output.summary), status: output.status,
      metrics: (output.metrics ?? []).map(([label, value]) => [trim(label), trim(value)]),
      findings: output.findings.slice(0, 25).map(item => ({ title: trim(item.title), detail: trim(item.detail), tone: item.tone })),
      context: { ...output.context, ...linked }
    };
    if (JSON.stringify(file.entries[id]) === JSON.stringify(entry)) return;
    file.entries[id] = entry;
    delete file.reviews[id];
    for (const [relation, sources] of Object.entries(relationships)) if (sources.includes(id)) delete file.reviews[relation];
  }

  function crossChecks(file) {
    const { orders, invoice, quotes, duplicate } = file.entries;
    const results = [];
    const orderRef = orders?.context.order;
    const invoiceOrder = invoice?.context.order;
    if (key(orderRef) && key(invoiceOrder)) {
      results.push({ id: 'order-invoice', title: 'Order reference on the invoice', ok: key(orderRef) === key(invoiceOrder),
        detail: `Customer order ${orderRef} · Invoice PO ${invoiceOrder}` });
    }
    const linkedSku = quotes?.context.sku;
    if (linkedSku && orders?.context.items) {
      const requested = orders.context.items.find(([sku]) => key(sku) === key(linkedSku))?.[1];
      const quoted = quotes.context.quantity;
      results.push({ id: 'order-quote', title: 'Quantity requested from suppliers', ok: requested === quoted,
        detail: `${linkedSku} · Order quantity ${requested ?? 'missing'} · Quote quantity ${quoted}` });
    }
    const extractedRef = invoice?.context.reference;
    const checkedRef = duplicate?.context.reference;
    if (key(extractedRef) && key(checkedRef)) {
      const vendor = value => key(String(value ?? '').replace(/\b(?:pvt|private|ltd|limited|inc|llp|llc)\b/gi, ''));
      results.push({ id: 'invoice-duplicate', title: 'Invoice used for duplicate screening',
        ok: key(extractedRef) === key(checkedRef) && vendor(invoice.context.supplier) === vendor(duplicate.context.supplier),
        detail: `Extracted ${extractedRef} from ${invoice.context.supplier || 'an unknown supplier'}. Screened ${checkedRef} from ${duplicate.context.supplier || 'an unknown supplier'}.`.replace(/\.\./g, '.') });
    }
    return results;
  }

  function totals(file) {
    const saved = checks.filter(id => file.entries[id]).length;
    const reviews = checks.filter(id => file.entries[id]?.status === 'Review' && !file.reviews[id]).length +
      crossChecks(file).filter(item => !item.ok && !file.reviews[item.id]).length;
    const completed = [...checks, ...Object.keys(relationships)].filter(id => file.reviews[id]).length;
    return { saved, reviews, completed };
  }

  globalThis.RelayCase = Object.freeze({ checks, read, persist, save, crossChecks, totals });
})();
