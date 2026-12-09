(() => {
  'use strict';
  const { normalize, types, fieldLabels, missing, makeRecord, invoiceLineKeys, supplierKey, ref, amount, date, declaredCurrency } = globalThis.RelayImpact;
  const aliasGroups = {
    receiptId: ['grn', 'grn no', 'grn number', 'grn reference', 'goods receipt no', 'goods receipt number', 'goods receipt note', 'goods received note', 'receiving report', 'receiving report no', 'receiving note no', 'receipt no', 'receipt number', 'receipt id', 'receipt reference'],
    accepted: ['accepted', 'good units', 'accepted units', 'units accepted', 'accepted quantity', 'quantity accepted', 'accepted qty', 'qty accepted', 'passed inspection'],
    rejected: ['rejected', 'rejected units', 'units rejected', 'rejected quantity', 'quantity rejected', 'rejected qty', 'qty rejected', 'failed inspection'],
    receiver: ['receiver', 'received by', 'inspected by', 'receiving clerk'],
    orderId: ['po', 'po no', 'po number', 'po reference', 'customer po', 'purchase order number', 'order id', 'order reference', 'order no', 'order number'],
    customer: ['buyer', 'customer name', 'client', 'ordered by', 'bill to', 'sold to'], due: ['delivery date', 'deliver by', 'required by', 'due date', 'need by', 'requested delivery', 'delivery deadline'],
    sku: ['product sku', 'item sku', 'product code', 'item code', 'item number', 'part number', 'model', 'model number'], quantity: ['qty', 'units', 'ordered quantity', 'order quantity', 'billed quantity', 'on hand', 'pieces', 'count'],
    supplier: ['vendor', 'vendor name', 'supplier name', 'sold by', 'seller', 'issuer', 'payee', 'beneficiary'],
    quoteId: ['quote reference', 'quote no', 'quotation number', 'quote id', 'rfq offer', 'bid reference'], available: ['stock', 'available', 'capacity', 'units available', 'supply quantity', 'quoted quantity'],
    minQuantity: ['moq', 'minimum quantity', 'minimum lot size', 'min order qty'], validThrough: ['valid until', 'validity date', 'quote expiry', 'expiry date', 'expiration date'],
    promisedDelivery: ['promised date', 'supplier committed delivery date', 'confirmed delivery date'],
    unitPrice: ['rate', 'price per unit', 'price each', 'unit rate', 'unit cost', 'selling price'], fees: ['shipping', 'shipping charge', 'freight', 'fees', 'delivery charge', 'handling', 'delivery fee'], leadDays: ['lead time', 'lead time days', 'delivery days', 'estimated delivery days'],
    invoiceId: ['invoice', 'invoice id', 'invoice ref', 'invoice no', 'inv no', 'bill no', 'bill number', 'invoice reference'], total: ['total', 'grand total', 'total payable', 'amount due', 'total due', 'invoice amount'],
    lineNumber: ['invoice line', 'invoice line number', 'line no', 'row number'], lineSubtotal: ['line amount', 'pre tax line amount', 'line net amount', 'item subtotal'],
    lineFreight: ['item freight', 'freight for line', 'line delivery charge'],
    subtotal: ['sub total', 'net amount', 'taxable amount', 'before tax'], tax: ['gst', 'vat', 'total tax', 'gst amount'], date: ['date', 'invoice date', 'order date', 'quote date', 'payment date', 'issued', 'bill date', 'settled on', 'posting date', 'receipt date', 'received on', 'receiving date', 'inspection date', 'date received', 'grn date'],
    paymentId: ['transaction id', 'transaction reference', 'payment id', 'utr', 'bank reference', 'transfer reference', 'voucher number', 'reference no'], amount: ['paid amount', 'amount', 'settled amount', 'transfer amount', 'scheduled amount', 'debit'],
    status: ['payment status', 'order status', 'quote status', 'record status', 'state'], currency: ['ccy', 'currency code'],
    voltage: ['input voltage', 'rated voltage'], current: ['input current', 'rated current'], connector: ['plug', 'connection'], width: ['width', 'mount width'],
    weight: ['net weight', 'item weight', 'unit weight'], cable: ['cable', 'cord length'], pack: ['pack size', 'pack qty', 'units per pack', 'units per box'], barcode: ['ean', 'gtin', 'bar code', 'upc'],
    warning: ['warning label', 'safety warning'], country: ['origin country', 'made in'], title: ['model name', 'item description', 'item name', 'description', 'product description', 'title']
  };
  const aliases = new Map(Object.keys(fieldLabels).flatMap(key => [key, fieldLabels[key], ...(aliasGroups[key] ?? [])].map(label => [normalize(label), key])));
  const marker = new RegExp(`^(${[...aliases.keys()].filter(key => key.length > 2).sort((a, b) => b.length - a.length).join('|')})\\.?[ \\t]+(.+)$`, 'i');
  const signals = {
    order: ['orderId', 'customer', 'due', 'quantity'], quote: ['quoteId', 'supplier', 'available', 'unitPrice', 'fees', 'leadDays', 'minQuantity', 'validThrough'],
    invoice: ['invoiceId', 'supplier', 'subtotal', 'tax', 'total', 'lineNumber', 'lineSubtotal', 'invoiceItems'], payment: ['paymentId', 'invoiceId', 'amount', 'status'],
    receipt: ['receiptId', 'accepted', 'rejected', 'receiver'],
    spec: ['sku', 'current', 'connector', 'width', 'voltage'], listing: ['sku', 'title', 'weight', 'pack', 'cable'],
    packaging: ['sku', 'barcode', 'country', 'pack', 'warning']
  };
  // Labelled documents provide character/token patterns. Structure and references supply independent evidence.
  const corpus = {
    order: ['purchase requisition sales order goods required by ship deliver buyer items ordered quantity requested', 'customer order fulfillment need by merchandise delivery schedule please send order confirmation units'],
    quote: ['supplier quotation proposal commercial offer per unit price freight availability valid until lead time', 'proforma quote bid pricing dispatch delivery days quantity available unit rate shipping fee'],
    invoice: ['tax invoice accounts payable bill net amount total due taxable value grand total supplier issued', 'sales invoice remittance balance due invoice reference subtotal gst item charges amount payable'],
    payment: ['bank transfer receipt ledger transaction paid payment settled debit duplicate clearing beneficiary reference utr', 'payment advice accounts payable remittance transfer scheduled invoice settled reference settlement voucher status'],
    receipt: ['goods receipt receiving inspection warehouse dock shipment accepted quantity rejected damaged supplier delivery GRN', 'goods received note receiving report inventory putaway inbound consignment quantities passed inspection received by storekeeper'],
    spec: ['approved specification engineering drawing datasheet nominal design requirements tolerances dc connector mounting width component current', 'product spec technical specification approved engineering revision electrical dimensions connector rating controlled document'],
    listing: ['product listing catalogue marketplace ecommerce online store listing features product copy shop weighs ships with pack size', 'catalog listing customer description merchandising includes cable weighs designed buy product details storefront'],
    packaging: ['packaging proof approved artwork label carton box barcode warning origin print packaging lot gtin net contents', 'printed package outer label case packaging artwork barcode country of origin pack quantity warning prepress']
  };
  function features(value) {
    const text = normalize(value).slice(0, 12000);
    const vector = new Map();
    for (const token of text.split(/\s+/)) {
      if (!/[a-z]{2}/.test(token)) continue;
      vector.set(`w:${token}`, 2);
      for (let index = 0; index + 3 <= token.length; index += 1) vector.set(`c:${token.slice(index, index + 3)}`, 1);
    }
    return vector;
  }
  const examples = Object.fromEntries(Object.entries(corpus).map(([kind, texts]) => [kind, texts.map(features)]));
  const trainingVectors = Object.values(examples).flat();
  const frequency = new Map();
  trainingVectors.forEach(vector => vector.forEach((_, key) => frequency.set(key, (frequency.get(key) ?? 0) + 1)));
  const weight = key => 1 + Math.log((trainingVectors.length + 1) / (1 + (frequency.get(key) ?? 0)));
  function similarity(left, right) {
    let product = 0, a = 0, b = 0;
    left.forEach((value, key) => { const w = weight(key); a += (value * w) ** 2; product += value * (right.get(key) ?? 0) * w * w; });
    right.forEach((value, key) => { b += (value * weight(key)) ** 2; });
    return a && b ? product / Math.sqrt(a * b) : 0;
  }

  function readDelimited(text, delimiter) {
    const rows = [];
    let current = '', row = [], quoted = false;
    for (let at = 0; at < text.length; at += 1) {
      const char = text[at];
      if (char === '"') {
        if (quoted && text[at + 1] === '"') { current += '"'; at += 1; }
        else if (quoted || !current) quoted = !quoted;
        else current += char;
      } else if (!quoted && (char === delimiter || char === '\n')) {
        row.push(current.trim()); current = '';
        if (char === '\n') { if (row.some(Boolean)) rows.push(row); row = []; }
      } else current += char;
    }
    row.push(current.trim());
    if (row.some(Boolean)) rows.push(row);
    return rows;
  }
  const headerMatches = row => new Set(row.map(cell => aliases.get(normalize(cell))).filter(Boolean)).size;
  const findHeader = rows => rows.slice(0, 12).findIndex(row => headerMatches(row) >= 2);
  function detectTable(text) {
    const candidates = [',', '\t', ';', '|'].map(delimiter => readDelimited(text, delimiter));
    return candidates.map(rows => ({ rows, index: findHeader(rows) })).filter(({ rows, index }) => index >= 0 && rows.length > index + 1)
      .sort((a, b) => headerMatches(b.rows[b.index]) - headerMatches(a.rows[a.index]))[0]?.rows ?? null;
  }
  function put(fields, key, raw) {
    if (!key || raw == null || raw === '' || fields[key]) return;
    const value = String(raw).trim();
    if (key === 'accepted' || key === 'rejected') {
      fields[key] = value.match(/^(\d+)\s*(?:units?|pcs?|pieces?)?$/i)?.[1] ?? value;
      return;
    }
    const quantity = ['quantity', 'available', 'leadDays', 'minQuantity'].includes(key);
    fields[key] = quantity ? value.match(/^\d+(?=\s*(?:days?|units?|pcs?|pieces?)?$)/i)?.[0] ?? value : value;
    if (key === 'fees' && /^(?:free|included|none)$/i.test(value)) fields[key] = '0';
  }
  function proseFields(text) {
    const fields = {};
    for (const line of text.split(/\r?\n/)) {
      const match = line.trim().match(/^([^:=]{1,65})\s*[:=]\s*(.+)$/) ?? line.trim().match(marker);
      if (match) put(fields, aliases.get(normalize(match[1])), match[2]);
    }
    if (!fields.title) put(fields, 'title', text.match(/(?:^|\n)(?:listing|product listing|packaging proof|product specification)\s*[:\-–]\s*([^\n]+)/i)?.[1]);
    if (!fields.sku) put(fields, 'sku', text.match(/\b(?:sku|model|part no\.?|item code)\s*[:#]?\s*([A-Z0-9]+(?:[-_/][A-Z0-9]+)+)/i)?.[1]);
    const attributes = {
      voltage: /\b(\d+(?:\.\d+)?\s*(?:kV|mV|V|volts?)\s*(?:DC|AC)?)\b/i,
      pack: /\b(?:pack of|pack contains|includes)\s*(\d+)\s*(?:units|pieces|items|pcs)?\b/i,
      cable: /\b(\d+(?:\.\d+)?\s*(?:mm|cm|m|in))\s*(?:long\s+)?(?:power\s+)?(?:cable|cord)\b/i,
      weight: /\b(?:weighs?|weight)\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:kg|g))\b/i,
      barcode: /\b(?:GTIN|EAN|barcode|UPC)\s*[:#]?\s*(\d{8,14})\b/i
    };
    for (const [key, pattern] of Object.entries(attributes)) put(fields, key, text.match(pattern)?.[1]?.trim().replace(/\bvolts?\b/i, 'V'));
    return fields;
  }
  // Header references apply to a single receiving document. Item quantities stay with their own SKU.
  function receiptLines(text) {
    const blocks = text.split(/\n(?=[ \t]*(?:sku|item code|product code|part number|item sku|product sku)\s*[:=])/i);
    if (blocks.length < 3) return [proseFields(text)];
    const heading = proseFields(blocks[0]);
    const shared = Object.fromEntries(['receiptId', 'supplier', 'orderId', 'date', 'receiver'].filter(key => heading[key]).map(key => [key, heading[key]]));
    const items = heading.sku ? blocks : blocks.slice(1);
    return items.map(item => ({ ...shared, ...proseFields(item) }));
  }
  function classify(fields, text, header) {
    const vector = features(text);
    const result = Object.keys(types).map(kind => {
      const clues = signals[kind].filter(key => fields[key] || header.includes(key));
      const exclusive = clues.filter(key => Object.values(signals).filter(list => list.includes(key)).length === 1).length;
      const score = clues.length * .11 + exclusive * .20 + Math.max(...examples[kind].map(example => similarity(vector, example))) * 1.6;
      return { kind, score, clues };
    }).sort((a, b) => b.score - a.score);
    const [best, next] = result;
    return { ...best, certainty: best.score < .34 || best.score - next.score < .13 ? 'Review classification' : best.clues.length >= 3 && best.score - next.score >= .25 ? 'Strong structure match' : 'Suggested classification',
      alternatives: result.slice(1, 3).map(item => item.kind) };
  }
  function enrich(kind, original, text, header = []) {
    const fields = { ...original };
    if (kind === 'invoice') {
      const invoice = globalThis.RelayEngine.readInvoice(text);
      const labels = { Supplier: 'supplier', 'Invoice number': 'invoiceId', 'Invoice date': 'date', 'Purchase order': 'orderId', Subtotal: 'subtotal', Tax: 'tax', 'Invoice total': 'total' };
      for (const [key, value] of Object.entries(invoice)) if (value) put(fields, labels[key], value);
      if (!fields.total) put(fields, 'total', fields.amount);
    }
    if (kind === 'payment') {
      if (!fields.amount) put(fields, 'amount', fields.total);
      if (!fields.paymentId) put(fields, 'paymentId', fields.receiptId);
    }
    if (kind === 'quote' && !fields.available) put(fields, 'available', fields.quantity);
    if (kind === 'order' && !header.length) {
      const existing = globalThis.RelayEngine.run('orders', ['Imported document', text]);
      const context = existing.context;
      put(fields, 'orderId', context?.order);
      put(fields, 'customer', context?.customer);
      put(fields, 'due', existing.facts?.find(([key]) => key === 'Requested delivery')?.[1]?.replace(/^Missing$/, ''));
      if (context?.items?.length) return context.items.map(([sku, quantity]) => ({ ...fields, sku, quantity }));
    }
    return [fields];
  }

  function groupedInvoiceRows(rows, header, initial) {
    const required = ['invoiceId', 'supplier', 'lineNumber', 'sku', 'quantity', 'lineSubtotal'];
    const expected = [...new Set([...required, ...invoiceLineKeys, 'subtotal', 'total', 'tax', 'currency', 'date'])];
    if (required.some(key => !header.includes(key) && !initial[key]) || !header.includes('lineNumber') ||
        (!header.includes('orderId') && !initial.orderId)) return { error: 'For line imports provide invoice number, supplier, line number, purchase order, SKU, quantity and line subtotal.' };
    if (expected.some(key => header.indexOf(key) !== header.lastIndexOf(key))) return { error: 'The invoice table has repeated headings. Give each invoice field one column.' };
    if (rows.length > 250) return { error: 'Import up to 250 rows at a time. Keep every line of an invoice together when splitting the sheet.' };
    const groups = new Map();
    for (const [index, row] of rows.entries()) {
      const raw = Object.fromEntries(expected.filter(key => !header.includes(key) && initial[key]).map(key => [key, initial[key]]));
      row.forEach((value, column) => put(raw, header[column], value));
      const seller = supplierKey(raw.supplier), id = ref(raw.invoiceId);
      if (!seller || !id) return { error: `Data row ${index + 1} needs the supplier and invoice reference. Repeat these fields for every line.` };
      const key = `${seller}|${id}`;
      if (!groups.has(key)) groups.set(key, { fields: { supplier: raw.supplier, invoiceId: raw.invoiceId }, lines: [] });
      const group = groups.get(key);
      for (const field of ['subtotal', 'tax', 'total', 'currency', 'date']) {
        const saved = group.fields[field];
        const next = raw[field];
        if (!next) continue;
        const identical = saved === next || (field === 'date' ? date(saved) !== null && date(saved) === date(next)
          : field === 'currency' ? saved?.toUpperCase() === next.toUpperCase()
          : amount(saved) !== null && amount(saved) === amount(next) && declaredCurrency({ subtotal: saved }) === declaredCurrency({ subtotal: next }));
        if (saved && !identical) return { error: `Rows for invoice ${raw.invoiceId} disagree on ${fieldLabels[field].toLowerCase()}. Verify its printed totals and dates.` };
        group.fields[field] ??= next;
      }
      const cells = invoiceLineKeys.map(field => raw[field] || '');
      if (cells.some(value => /[|\r\n]/.test(value))) return { error: `Data row ${index + 1} contains a line break or pipe in an invoice line field.` };
      group.lines.push(cells.join(' | '));
    }
    const common = [...groups.values()].map(group => ({ ...group.fields, invoiceItems: group.lines.join('\n') }));
    return { common };
  }

  function inspect(input, forced) {
    const text = String(input.text ?? '').replace(/^\uFEFF/, '').slice(0, 1300000);
    const table = input.rows?.length ? input.rows : detectTable(text);
    const headerIndex = table ? findHeader(table) : -1;
    if (table && headerIndex < 0 && !text) return { error: 'No recognisable headings found. Add headings like Purchase order, SKU, and Quantity, or paste the data as text.' };
    const header = headerIndex >= 0 ? table[headerIndex].map(cell => aliases.get(normalize(cell))) : [];
    const rows = headerIndex >= 0 ? table.slice(headerIndex + 1).filter(row => row.some(Boolean)) : [];
    const preamble = headerIndex > 0 ? table.slice(0, headerIndex).map(row => row.filter(Boolean).join(': ')).join('\n') : '';
    const initial = proseFields(header.length ? preamble : text);
    const result = classify(initial, [input.name, input.sheet, text.slice(0, 2500), ...(table?.[headerIndex] ?? [])].join(' '), header);
    const kind = forced || result.kind;
    const common = [];
    const expanded = kind === 'invoice' && header.length && (header.includes('lineNumber') || header.includes('lineSubtotal'));
    if (expanded) {
      const grouped = groupedInvoiceRows(rows, header, initial);
      if (grouped.error) return { error: grouped.error };
      common.push(...grouped.common);
    } else if (header.length) {
      for (const row of rows.slice(0, 250)) {
        const fields = kind === 'receipt' ? Object.fromEntries(['receiptId', 'supplier', 'orderId', 'date', 'receiver']
          .filter(key => initial[key] && !header.includes(key)).map(key => [key, initial[key]])) : {};
        row.forEach((value, index) => put(fields, header[index], value));
        common.push(...enrich(kind, fields, '', header));
      }
    } else if (kind === 'receipt') common.push(...receiptLines(text));
    else common.push(...enrich(kind, initial, text));
    const candidates = common.map((fields, index) => ({ record: makeRecord(kind, fields, [input.name, input.sheet,
      expanded ? 'Grouped invoice lines' : header.length ? `data row ${index + 1}` : ''].filter(Boolean).join(' · ')), missing: missing(kind, fields) }));
    const notes = [];
    if (Number.isFinite(input.confidence)) notes.push(`OCR engine reported ${Math.round(input.confidence)}% text confidence. Compare important fields with the document.`);
    if (rows.length > 250) notes.push(`Only the first 250 of ${rows.length} rows were analysed. Split the sheet to import the rest.`);
    if (forced) notes.push('Type selected by reviewer.');
    if (expanded) notes.push('Line items are grouped under their invoice and supplier. Compare the complete breakdown and printed totals before saving.');
    return { kind, classification: result, candidates, notes };
  }

  async function workbook(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 15 * 1024 * 1024) throw new Error('Choose a workbook smaller than 15 MB.');
    const data = new DataView(bytes.buffer);
    const decoder = new TextDecoder();
    const u16 = offset => data.getUint16(offset, true);
    const u32 = offset => data.getUint32(offset, true);
    let end = bytes.length - 22;
    while (end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50) end -= 1;
    if (end < Math.max(0, bytes.length - 65557)) throw new Error('The workbook archive could not be read. Save an unencrypted XLSX or CSV copy.');
    const count = u16(end + 10), entries = new Map();
    let offset = u32(end + 16);
    if (count > 4000 || u16(end + 4) || u16(end + 6)) throw new Error('This workbook archive format is unsupported. Use a standard XLSX or CSV copy.');
    for (let index = 0; index < count; index += 1) {
      if (offset + 46 > bytes.length || u32(offset) !== 0x02014b50) throw new Error('The workbook directory is incomplete.');
      const nameLength = u16(offset + 28), extra = u16(offset + 30), comment = u16(offset + 32);
      const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
      entries.set(name, { flags: u16(offset + 8), method: u16(offset + 10), packed: u32(offset + 20), size: u32(offset + 24), start: u32(offset + 42) });
      offset += 46 + nameLength + extra + comment;
    }
    let expanded = 0;
    async function xml(path, required = true) {
      const item = entries.get(path);
      if (!item) { if (required) throw new Error('A workbook component is missing.'); return null; }
      if (item.size > 15 * 1024 * 1024 || item.flags & 1 || item.start + 30 > bytes.length || u32(item.start) !== 0x04034b50) throw new Error('The workbook component is too large, encrypted, or unreadable.');
      const start = item.start + 30 + u16(item.start + 26) + u16(item.start + 28);
      if (start + item.packed > bytes.length) throw new Error('A workbook component is incomplete.');
      const compressed = bytes.subarray(start, start + item.packed);
      let result = compressed;
      if (item.method === 8) {
        const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        result = new Uint8Array(item.size);
        let at = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (at + value.length > result.length) throw new Error('Workbook size does not match its directory.');
            result.set(value, at); at += value.length;
          }
        } finally { await reader.cancel(); }
        if (at !== item.size) throw new Error('Workbook component could not be expanded completely.');
      } else if (item.method !== 0 || item.size !== item.packed) throw new Error('Unsupported workbook compression.');
      expanded += result.length;
      if (expanded > 30 * 1024 * 1024) throw new Error('Workbook data exceeds the offline import limit. Split it into smaller files.');
      const payload = decoder.decode(result);
      if (/<!DOCTYPE/i.test(payload)) throw new Error('Unsupported workbook declaration.');
      const doc = new DOMParser().parseFromString(payload, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) throw new Error('Workbook contains unreadable XML.');
      return doc;
    }
    const elements = (node, name) => [...node.getElementsByTagNameNS('*', name)];
    const book = await xml('xl/workbook.xml'), relations = await xml('xl/_rels/workbook.xml.rels');
    const map = new Map(elements(relations, 'Relationship').filter(item => item.getAttribute('TargetMode') !== 'External').map(item => [item.getAttribute('Id'), item.getAttribute('Target')]));
    const stringsDoc = await xml('xl/sharedStrings.xml', false);
    const textOf = node => elements(node, 't').map(element => element.textContent).join('');
    const strings = stringsDoc ? elements(stringsDoc, 'si').map(textOf) : [];
    const sheets = elements(book, 'sheet');
    if (sheets.length > 12) throw new Error('Import up to 12 sheets per workbook. Split this workbook or export the relevant sheets.');
    const output = [];
    for (const sheet of sheets) {
      const rid = [...sheet.attributes].find(attribute => attribute.localName === 'id')?.value;
      const target = map.get(rid);
      if (!target) continue;
      const path = new URL(target, 'https://workbook.invalid/xl/').pathname.slice(1);
      if (!path.startsWith('xl/worksheets/')) continue;
      const doc = await xml(path);
      const rows = [];
      const worksheetRows = elements(doc, 'row');
      let truncated = worksheetRows.length > 1000;
      for (const row of worksheetRows.slice(0, 1000)) {
        const cells = [];
        for (const cell of elements(row, 'c')) {
          const letters = (cell.getAttribute('r') || '').match(/^[A-Z]+/)?.[0] ?? '';
          const column = [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
          if (column > 150) truncated = true;
          if (column < 0 || column > 150) continue;
          const type = cell.getAttribute('t');
          const value = elements(cell, 'v')[0]?.textContent ?? '';
          cells[column] = type === 's' ? strings[Number(value)] ?? '' : type === 'inlineStr' ? textOf(cell) : type === 'e' ? '' : value;
        }
        if (cells.some(Boolean)) rows.push(cells);
      }
      if (rows.length) output.push({ name: file.name, sheet: sheet.getAttribute('name'), rows, truncated });
    }
    if (!output.length) throw new Error('No non-empty worksheets were found.');
    return output;
  }
  globalThis.RelayIntake = Object.freeze({ inspect, workbook });
})();
