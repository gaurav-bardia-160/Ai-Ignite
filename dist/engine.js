(() => {
  'use strict';

  const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(value);
  const clean = value => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const compact = value => clean(value).replace(/ /g, '');
  const lines = text => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const regexp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const number = value => {
    const normalized = String(value ?? '').trim().replace(/^\(\s*(.*?)\s*\)$/, '-$1')
      .replace(/^(-?)\s*(?:INR|Rs\.?|₹)\s*/i, '$1').replace(/\s*(?:INR|₹)$/i, '').replace(/,/g, '');
    return /^[+-]?\d+(?:\.\d+)?$/.test(normalized) && Number.isFinite(Number(normalized)) ? Number(normalized) : NaN;
  };
  const fieldMap = text => Object.fromEntries(lines(text).map(line => line.match(/^(.+?)\s*[:=]\s*(.+)$/)).filter(Boolean).map(([, key, value]) => [clean(key), value.trim()]));
  const read = (map, ...keys) => keys.map(key => map[clean(key)]).find(Boolean) ?? '';
  const csv = text => lines(text).map(line => {
    const quoted = /(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g;
    return Array.from(line.matchAll(quoted), ([, cell, plain]) => (cell?.replace(/""/g, '"') ?? plain).trim());
  });
  const date = text => {
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const dmy = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
    const named = text.match(/^(\d{1,2})(?:st|nd|rd|th)?[ /.\-]+([a-z]{3,9})[ ,./\-]+(\d{4})$/i);
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const namedMonth = named ? months.indexOf(named[2].toLowerCase().slice(0, 3)) + 1 : 0;
    const dayFirst = dmy ?? (namedMonth ? [null, named[1], String(namedMonth), named[3]] : null);
    if (!iso && !dayFirst) return null;
    const [, year, month, day] = iso ?? [null, dayFirst[3], dayFirst[2].padStart(2, '0'), dayFirst[1].padStart(2, '0')];
    const key = `${year}-${month}-${day}`;
    const parsed = new Date(`${key}T00:00:00Z`);
    return !Number.isNaN(+parsed) && parsed.toISOString().startsWith(key) ? +parsed : null;
  };
  const table = (columns, rows) => ({ columns, rows });
  const finding = (title, detail, tone = 'warn') => ({ title, detail, tone });
  const result = (title, summary, findings, data, metrics = []) => ({ title, summary, findings, data, metrics,
    status: findings.some(item => item.tone === 'warn') ? 'Review' : 'Clear' });
  const invalid = message => ({ title: 'More input needed', summary: message, findings: [], data: null, metrics: [], status: 'Needs input' });

  const invoiceKeys = {
    'Supplier': ['supplier', 'supplier name', 'vendor', 'vendor name', 'from', 'seller', 'sold by', 'issued by'],
    'Invoice number': ['invoice number', 'invoice no', 'invoice id', 'invoice #', 'inv no', 'bill number', 'bill no'],
    'Invoice date': ['invoice date', 'issued', 'issue date', 'bill date', 'date'],
    'Purchase order': ['purchase order number', 'purchase order', 'po number', 'po no', 'po ref', 'po #', 'po'],
    'Subtotal': ['subtotal', 'sub total', 'net amount', 'taxable amount', 'amount before tax'],
    'Tax': ['tax', 'gst', 'total tax', 'gst amount', 'total gst', 'tax amount'],
    'Invoice total': ['total', 'grand total', 'amount due', 'invoice total', 'total due', 'total payable']
  };
  const invoiceLabels = Object.values(invoiceKeys).flat().sort((a, b) => b.length - a.length).map(regexp).join('|');
  const invoicePattern = new RegExp(`(?:^|[|\\t]| {2,})\\s*(${invoiceLabels})(?=[\\s:#.=-]|$)\\s*[.:#=–-]*\\s*`, 'gi');

  function readInvoice(text) {
    const map = fieldMap(text);
    for (const line of lines(text)) {
      const markers = Array.from(line.matchAll(invoicePattern));
      markers.forEach((match, index) => {
        const val = line.slice(match.index + match[0].length, markers[index + 1]?.index).trim();
        if (val) map[clean(match[1])] = val;
      });
    }
    const values = Object.fromEntries(Object.entries(invoiceKeys).map(([label, aliases]) => [label, read(map, ...aliases)]));
    values['Invoice number'] ||= text.match(/\b(?:invoice\s*(?:no\.?|number|#|id)|inv\.)\s*[:#]?\s*([A-Z0-9][A-Z0-9/-]*\d[A-Z0-9/-]*)/i)?.[1] ?? '';
    if (!values.Supplier) values.Supplier = lines(text).slice(0, 5).find(line => line.length <= 100 && /\b(?:ltd\.?|limited|llp|inc\.?)$/i.test(line) && !/^(?:bill to|ship to|customer)\b/i.test(line)) ?? '';
    const taxParts = ['cgst', 'sgst', 'igst'].map(key => number(read(map, key, `${key} amount`))).filter(Number.isFinite);
    if (!values.Tax && taxParts.length) values.Tax = String(Math.round(taxParts.reduce((sum, value) => sum + value, 0) * 100) / 100);
    return values;
  }

  function invoice([text]) {
    if (!text.trim()) return invalid('Paste an invoice or import a document to extract its fields.');
    const values = readInvoice(text);
    const required = Object.keys(values).filter(key => key !== 'Purchase order');
    const missing = required.filter(key => !values[key]);
    const findings = missing.map(key => finding(`${key} is missing`, 'Check the source and add this field to the extracted text.'));
    if (values['Invoice date'] && date(values['Invoice date']) === null) findings.push(finding('Invoice date needs review', 'Check that the date exists. Supported formats include YYYY-MM-DD, DD/MM/YYYY and 18 Nov 2026.'));
    const amountKeys = ['Subtotal', 'Tax', 'Invoice total'];
    const amounts = amountKeys.map(key => number(values[key]));
    amountKeys.forEach((key, i) => {
      if (values[key] && !Number.isFinite(amounts[i])) findings.push(finding(`${key} is unreadable`, `“${values[key]}” could not be read as an amount.`));
    });
    const [subtotal, tax, total] = amounts;
    if (amounts.every(Number.isFinite)) {
      const expected = subtotal + tax;
      findings.push(Math.abs(expected - total) > 0.010001
        ? finding(`Total is off by ${money(Math.abs(expected - total))}`, `Subtotal plus tax equals ${money(expected)}. The invoice says ${money(total)}.`)
        : finding('Amounts reconcile', `${money(subtotal)} subtotal plus ${money(tax)} tax equals ${money(total)}.`, 'ok'));
    }
    const fields = Object.values(values).filter(Boolean).length;
    return { ...result('Invoice fields extracted', `${fields} of ${Object.keys(values).length} fields captured. Review the extracted values before posting.`, findings,
      table(['Field', 'Extracted value'], Object.entries(values).map(([key, value]) => [key, value || 'Missing'])),
      [['Fields found', `${fields}/${Object.keys(values).length}`], ['Invoice total', Number.isFinite(total) ? money(total) : 'Unavailable']]),
      context: { reference: values['Invoice number'], order: values['Purchase order'], supplier: values.Supplier },
      handoff: Object.entries(values).filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join('\n') };
  }

  function quotes([quantityText, deadlineText, text]) {
    const quantity = number(quantityText);
    const deadline = deadlineText.trim() ? number(deadlineText) : Infinity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || deadline < 0 || Number.isNaN(deadline)) return invalid('Enter a positive whole quantity and a valid delivery limit.');
    const rows = [];
    let section = [];
    function flush() {
      if (!section.length) return;
      const map = fieldMap(section.join('\n'));
      rows.push([read(map, 'supplier', 'vendor', 'company', 'from'), read(map, 'available', 'available quantity', 'quantity', 'qty', 'stock'),
        read(map, 'unit price', 'unit cost', 'price per unit', 'rate'), read(map, 'fees', 'shipping', 'freight', 'delivery fee', 'shipping cost'),
        read(map, 'delivery days', 'delivery', 'lead time', 'lead time days')]);
      section = [];
    }
    for (const line of lines(text)) {
      if (/^(?:supplier|vendor|company|from)\s*[:=]/i.test(line)) { flush(); section.push(line); continue; }
      if (section.length && /^[\w /-]+\s*[:=]/.test(line)) { section.push(line); continue; }
      const row = csv(line)[0];
      if (row.length < 5) continue;
      flush();
      if (!['supplier', 'vendor', 'company'].includes(clean(row[0]))) rows.push(row);
    }
    flush();
    const parsed = rows.map(([supplier, cap, rate, fees, days]) => ({ supplier, cap: number(cap?.replace(/\s+(?:units?|pcs?)$/i, '')), rate: number(rate), fees: /^(?:free|none|included)$/i.test(fees) ? 0 : number(fees), days: number(days?.replace(/\s+(?:business\s+)?days?$/i, '')) }));
    const valid = parsed.filter(item => item.supplier && Number.isSafeInteger(item.cap) && [item.cap, item.rate, item.fees, item.days].every(n => Number.isFinite(n) && n >= 0));
    if (!valid.length) return invalid('Add a quotation with a supplier, available quantity, unit price, fees and delivery days.');
    const offers = valid.map(item => ({ ...item, price: item.rate * quantity + item.fees, complete: item.cap >= quantity, onTime: item.days <= deadline }))
      .sort((a, b) => Number(b.complete && b.onTime) - Number(a.complete && a.onTime) || a.price - b.price || a.days - b.days);
    const eligible = offers.filter(item => item.complete && item.onTime);
    const [winner, runnerUp] = eligible;
    const findings = winner ? [finding(`${winner.supplier} is the lowest eligible quote`, `${money(winner.rate)} × ${quantity} + ${money(winner.fees)} fees. Delivery in ${winner.days} days.`, 'ok')]
      : [finding('No quote meets both requirements', 'Check quantity and delivery limits before choosing a supplier.')];
    offers.filter(item => !item.complete || !item.onTime).forEach(item => findings.push(finding(`${item.supplier} needs review`, [!item.complete && `Can supply ${item.cap} of ${quantity} units`, !item.onTime && `Needs ${item.days} days (limit ${deadline})`].filter(Boolean).join('. ') + '.')));
    if (valid.length < rows.length) findings.push(finding('Some quote rows were skipped', `${rows.length - valid.length} row(s) had missing or invalid values.`));
    return { ...result('Supplier quotes compared', 'Quotes that meet your requirements are ranked by delivered cost.', findings,
      table(['Supplier', 'Available', 'Unit price', 'Fees', 'Delivery', 'Delivered cost', 'Eligibility'], offers.map(item => [item.supplier, item.cap, money(item.rate), money(item.fees), `${item.days} days`, item.complete ? money(item.price) : 'Partial quote', item.complete && item.onTime ? 'Eligible' : 'Review'])),
      [['Eligible quotes', `${eligible.length}/${offers.length}`], ['Best eligible cost', winner ? money(winner.price) : 'Unavailable'], ...(runnerUp ? [['Next eligible cost gap', money(runnerUp.price - winner.price)]] : [])]),
      context: { quantity, supplier: winner?.supplier ?? '' } };
  }

  function oneEditApart(a, b) {
    if (Math.min(a.length, b.length) < 7 || Math.abs(a.length - b.length) > 1 || a === b) return false;
    let mismatch = 0;
    while (mismatch < Math.min(a.length, b.length) && a[mismatch] === b[mismatch]) mismatch += 1;
    if (a.length > b.length) return a.slice(mismatch + 1) === b.slice(mismatch);
    if (b.length > a.length) return a.slice(mismatch) === b.slice(mismatch + 1);
    return a.slice(mismatch + 1) === b.slice(mismatch + 1) ||
      a[mismatch] === b[mismatch + 1] && a[mismatch + 1] === b[mismatch] && a.slice(mismatch + 2) === b.slice(mismatch + 2);
  }

  function duplicate([current, ledger]) {
    const values = readInvoice(current);
    const supplier = values.Supplier;
    const id = values['Invoice number'];
    const total = number(values['Invoice total']);
    const issued = date(values['Invoice date']);
    if (!supplier || !id || !Number.isFinite(total)) return invalid('Provide the supplier, invoice number and total for the incoming invoice.');
    const vendorKey = value => clean(value).replace(/\b(?:pvt|private|ltd|limited|inc|llp|llc)\b/g, '').replace(/ /g, '');
    const incomingVendor = vendorKey(supplier);
    const rows = csv(ledger).filter(row => !['supplier', 'vendor'].includes(clean(row[0])));
    const valid = rows.filter(([name, reference, , amount]) => name && reference && Number.isFinite(number(amount)));
    if (!valid.length) return invalid('Add at least one ledger row to compare with the incoming invoice.');
    const candidates = valid.map(([name, reference, dateText, amount, payment]) => {
      const ledgerVendor = vendorKey(name);
      const sameVendor = incomingVendor !== '' && incomingVendor === ledgerVendor;
      const similarVendor = oneEditApart(incomingVendor, ledgerVendor);
      const sameId = compact(id) !== '' && compact(reference) === compact(id);
      const sameAmount = Math.abs(total - number(amount)) < 0.01;
      const entryDate = date(dateText ?? '');
      const closeDate = issued !== null && entryDate !== null && Math.abs(issued - entryDate) <= 3 * 86400000;
      const reasons = [sameVendor && 'supplier', similarVendor && 'similar supplier spelling', sameId && 'invoice number', sameAmount && 'amount', closeDate && 'date within 3 days'].filter(Boolean);
      const rank = sameVendor && sameId ? 2 : sameAmount && closeDate && (sameVendor || (similarVendor && sameId)) ? 1 : 0;
      return { name, reference, amount: number(amount), payment: payment || 'Unknown', reasons, rank };
    }).filter(item => item.rank).sort((a, b) => b.rank - a.rank || b.reasons.length - a.reasons.length);
    const paid = candidates.find(item => item.rank === 2 && item.reasons.includes('amount') && clean(item.payment) === 'paid');
    const findings = candidates.map(item => finding(`${item.rank === 2 ? 'Strong match' : 'Possible match'} · ${item.reference}`, `${item.name} matches on ${item.reasons.join(', ')}. Ledger status is ${item.payment}. Confirm the record before paying.`));
    if (!findings.length) findings.push(finding('No likely duplicate found', `${valid.length} ledger rows checked for repeated invoice IDs or a matching supplier, amount and date.`, 'ok'));
    if (rows.length > valid.length) findings.push(finding('Some ledger rows were skipped', `${rows.length - valid.length} row(s) were missing a supplier, invoice number or amount.`));
    return { ...result(candidates.length ? 'Potential duplicate found' : 'Duplicate check complete', `Incoming invoice ${id} from ${supplier} for ${money(total)}.`, findings,
      table(['Ledger invoice', 'Supplier', 'Ledger total', 'Status', 'Matched evidence'], candidates.map(item => [item.reference, item.name, money(item.amount), item.payment, item.reasons.join(', ')])),
      [['Ledger rows checked', valid.length], ['Potential matches', candidates.length], ['Possible repeat payment', paid ? money(total) : '—']]),
      context: { reference: id, supplier } };
  }

  const units = {
    mm: ['length', 1], cm: ['length', 10], m: ['length', 1000], in: ['length', 25.4], inch: ['length', 25.4], inches: ['length', 25.4],
    g: ['mass', 1], kg: ['mass', 1000], v: ['voltage', 1], kv: ['voltage', 1000], mv: ['voltage', 0.001],
    a: ['current', 1], ma: ['current', 0.001], w: ['power', 1], kw: ['power', 1000], hz: ['frequency', 1], khz: ['frequency', 1000]
  };
  const measurement = value => {
    const m = value.trim().match(/^(-?\d+(?:\.\d+)?)\s*([a-z]+?)(?:\s*(dc|ac))?$/i);
    const unit = m && units[m[2].toLowerCase()];
    return unit ? { dimension: unit[0], value: Number(m[1]) * unit[1], qualifier: m[3]?.toLowerCase() ?? '' } : null;
  };
  function compareValue(expected, actual) {
    const rule = expected.match(/^(>=|<=|≥|≤|>|<|=)\s*(.+)$/);
    const expectedValue = rule?.[2] ?? expected;
    const want = measurement(expectedValue);
    const got = measurement(actual);
    const scalar = Number.isFinite(number(expectedValue)) && Number.isFinite(number(actual));
    if (want && got && want.dimension === got.dimension && want.qualifier === got.qualifier || rule && scalar) {
      const right = want?.value ?? number(expectedValue);
      const left = got?.value ?? number(actual);
      const equal = Math.abs(right - left) < 1e-8;
      switch (rule?.[1]) {
        case '>=': case '≥': return left > right || equal;
        case '<=': case '≤': return left < right || equal;
        case '>': return left > right && !equal;
        case '<': return left < right && !equal;
        default: return equal;
      }
    }
    if (rule) return false;
    return expected.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() === actual.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  const aliases = {
    'model number': 'model', 'part number': 'model', 'product sku': 'sku', 'input voltage': 'voltage', 'pack qty': 'pack quantity',
    'pack size': 'pack quantity', 'units per pack': 'pack quantity', 'gross weight': 'weight', 'item weight': 'weight',
    'cord length': 'cable length', 'power cable': 'cable length', 'box contents': 'pack quantity',
    'warning label': 'warning', 'safety warning': 'warning', 'bar code': 'barcode', 'ean': 'barcode', 'gtin': 'barcode', 'country': 'country of origin'
  };
  const canonical = text => Object.fromEntries(Object.entries(fieldMap(text)).map(([key, value]) => [Object.hasOwn(aliases, key) ? aliases[key] : key, value]));
  const capitalize = key => key[0].toUpperCase() + key.slice(1);

  const prosePatterns = {
    model: /\b(?:model(?: number)?|part number)\s*[:#-]?\s*([A-Z0-9]+(?:[-_/][A-Z0-9]+)+)\b/i,
    voltage: /\b(\d+(?:\.\d+)?\s*(?:kV|mV|V|volts?)\s*(?:DC|AC)?)\b/i,
    'cable length': /\b(\d+(?:\.\d+)?\s*(?:mm|cm|m|inches|in))\s*(?:long\s+)?(?:power\s+)?(?:cable|cord)\b|\b(?:cable|cord)(?:\s+length)?\s*(?:of\s+|[:=]\s*)?(\d+(?:\.\d+)?\s*(?:mm|cm|m|inches|in))\b/i,
    weight: /\b(?:weighs?|weight(?:\s+of)?)\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:kg|g))\b|\b(\d+(?:\.\d+)?\s*(?:kg|g))\s*(?:gross\s+)?weight\b/i,
    'pack quantity': /\b(?:pack of|sold in packs of|includes)\s*(\d+)\b|\b(\d+)\s*(?:units|pieces|items|pcs)\s*per\s*(?:box|pack)\b/i
  };

  function compare([reference, candidate], mode) {
    const baseline = canonical(reference);
    const keys = Object.keys(baseline);
    const observed = canonical(candidate);
    const evidence = [];
    const proofKeys = [...keys, 'model', 'barcode', 'voltage', 'pack quantity', 'warning', 'country of origin'];
    if (mode === 'packaging') {
      for (const line of lines(candidate)) {
        const key = proofKeys.find(name => new RegExp(`^${regexp(name)}\\s+(?=\\S)`, 'i').test(line));
        if (!key || Object.hasOwn(observed, key)) continue;
        observed[key] = line.slice(key.length).trim();
        evidence.push([capitalize(key), line]);
      }
    }
    if (mode === 'listing') {
      const listingText = candidate.replace(/^\s*(?:description|about this item|product details)\s*:/gim, '');
      for (const key of Object.keys(prosePatterns)) {
        if (Object.hasOwn(observed, key)) continue;
        const match = listingText.match(prosePatterns[key]);
        const found = match?.slice(1).find(Boolean)?.trim().replace(/\bvolts?\b/i, 'V');
        if (!found) continue;
        observed[key] = found;
        evidence.push([capitalize(key), match[0].trim()]);
      }
      for (const label of ['title', 'description', 'about this item', 'product details']) delete observed[label];
    }
    if (!keys.length || !Object.keys(observed).length) return invalid('Add at least one label and value to each input, such as “Voltage: 24 V DC”.');
    const findings = [];
    const rows = keys.map(key => {
      const expected = baseline[key];
      const actual = Object.hasOwn(observed, key) ? observed[key] : '';
      const label = capitalize(key);
      if (!actual) {
        findings.push(finding(`${label} is missing`, `The reference requires “${expected}”. Add or verify it on the candidate.`));
        return [label, expected, 'Missing', 'Missing'];
      }
      const equal = compareValue(expected, actual);
      if (!equal) findings.push(finding(`${label} differs`, `Expected “${expected}”, found “${actual}”.`));
      return [label, expected, actual, equal ? 'Match' : 'Mismatch'];
    });
    if (mode === 'listing' || mode === 'packaging') {
      for (const key of Object.keys(observed).filter(key => !Object.hasOwn(baseline, key))) {
        findings.push(finding(`${capitalize(key)} needs verification`, `The candidate says “${observed[key]}”. This field is absent from the approved reference.`));
        rows.push([capitalize(key), '—', observed[key], 'Unverified']);
      }
    }
    const matched = rows.filter(row => row[3] === 'Match').length;
    if (!findings.length) findings.push(finding('All supplied checks pass', `${matched} fields agree with the reference.`, 'ok'));
    const label = { compatibility: 'Compatibility', listing: 'Product listing', packaging: 'Packaging' }[mode];
    const subject = { compatibility: 'component specification', listing: 'listing', packaging: 'print proof' }[mode];
    return { ...result(`${label} check complete`, `Compared the ${subject} against ${keys.length} reference fields.`, findings,
      table(['Field', 'Reference', 'Candidate', 'Check'], rows), [['Matching fields', `${matched}/${keys.length}`], ['Fields to review', rows.length - matched]]),
      evidence };
  }

  function orders([source, text]) {
    if (!text.trim()) return invalid('Paste an order message or import an order document.');
    const messageLines = lines(text).map(line => line.replace(/^\[?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}[, ]+\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\]?\s*[-–]?\s*[^:]{1,80}:\s*/i, ''));
    const map = fieldMap(messageLines.join('\n'));
    const customer = read(map, 'customer', 'customer name', 'client', 'company', 'buyer', 'ship to', 'ordered by') || text.match(/\b(?:this is|order for)\s+([^\n,.]+)/i)?.[1]?.trim() || read(map, 'from');
    const orderId = read(map, 'order', 'order id', 'order number', 'purchase order', 'po', 'po no') || text.match(/\b(?:PO|SO|ORD)[- ]\d{2,}\b/i)?.[0];
    const delivery = read(map, 'delivery', 'delivery date', 'deliver by', 'need by', 'required by') || text.match(/\b(?:deliver by|need (?:them )?by)\s+([^\n,.]+)/i)?.[1];
    const sku = '(?:[A-Z]{1,12}[-_][A-Z0-9]+(?:[-_][A-Z0-9]+)*|[A-Z]{2,12}\\d[A-Z0-9]{0,12})';
    const itemPattern = new RegExp(`\\b(${sku})\\s*[,|:]?\\s*(?:[x×]|qty\\.?\\s*[:=]?)\\s*(\\d+)\\b|\\b(\\d+)\\s*(?:[x×]|units?(?: of)?|pcs?(?: of)?)\\s*(${sku})\\b|\\b(${sku})(?:[ ]*[,|;]\\s*|[ \\t]{2,}|\\t+)\\s*(\\d+)\\b`, 'gi');
    const found = new Map();
    const evidence = new Map();
    for (const original of messageLines) {
      const line = original.replace(/^(?:[-•*]\s*|\d+[.)]\s+)/, '');
      if (/^(?:from|to|subject|customer|client|buyer|po|purchase order|order(?: id| number)?|delivery(?: date)?|ship to)\s*:/i.test(line)) continue;
      for (const match of line.matchAll(itemPattern)) {
        const code = (match[1] || match[4] || match[5]).toUpperCase();
        const qty = Number(match[2] || match[3] || match[6]);
        if (Number.isSafeInteger(qty) && qty > 0) {
          found.set(code, (found.get(code) ?? 0) + qty);
          evidence.set(code, [...(evidence.get(code) ?? []), match[0].trim()]);
        }
      }
    }
    const findings = [];
    if (!found.size) findings.push(finding('No line items could be read', 'Include a SKU and quantity on each item line, for example “LAMP-24 × 80”.'));
    if (!customer) findings.push(finding('Customer is missing', 'Add the customer name before confirming this order.'));
    if (!delivery) findings.push(finding('Delivery date is missing', 'Confirm the delivery date with the customer.'));
    if (!orderId) findings.push(finding('Order reference is missing', 'Add an order or purchase-order number for tracking.'));
    if (!findings.length) findings.push(finding('Order details captured', 'Verify the extracted quantities against the source before fulfilment.', 'ok'));
    const rows = Array.from(found.entries());
    return { ...result('Order extracted', `${customer || 'Unknown customer'} · ${orderId || 'No reference'} · ${source || 'Order text'}`, findings,
      table(['SKU', 'Quantity'], rows), [['Line items', rows.length], ['Total units', rows.reduce((sum, [, qty]) => sum + qty, 0)], ['Deliver by', delivery || 'Confirm date']]),
      facts: [['Customer', customer || 'Missing'], ['Order reference', orderId || 'Missing'], ['Source', source || 'Order text'], ['Requested delivery', delivery || 'Missing']],
      evidence: Array.from(evidence, ([code, sources]) => [code, sources.join(' · ')]),
      context: { order: orderId ?? '', customer, items: rows } };
  }

  const fittingCut = (free, length, kerf) => {
    if (Math.abs(free - length) < 1e-8) return 0;
    const left = free - length - kerf;
    return left >= -1e-8 ? Math.max(0, left) : -1;
  };

  function planMaterial(bins, pieces, kerf, budget) {
    const free = bins.map(bin => bin.length);
    const assignments = pieces.map(piece => {
      let selected = -1;
      let smallest = Infinity;
      for (let i = 0; i < free.length; i += 1) {
        const left = fittingCut(free[i], piece.length, kerf);
        if (left < 0 || left >= smallest) continue;
        selected = i;
        smallest = left;
      }
      if (selected >= 0) free[selected] = smallest;
      return selected;
    });
    const greedyCount = assignments.filter(index => index >= 0).length;
    if (greedyCount === pieces.length || !bins.length) return { assignments, exact: true, improved: false };
    if (pieces.length > 18 || bins.length > 10 || budget.left <= 0) return { assignments, exact: false, improved: false };

    const remaining = new Array(pieces.length + 1).fill(0);
    for (let i = pieces.length - 1; i >= 0; i -= 1) remaining[i] = remaining[i + 1] + pieces[i].length;
    const space = bins.map(bin => bin.length);
    const current = assignments.map(() => -1);
    let best = assignments;
    let bestCount = greedyCount;
    const greedyLength = pieces.reduce((sum, piece, index) => sum + (assignments[index] >= 0 ? piece.length : 0), 0);
    let bestLength = greedyLength;
    let interrupted = false;

    function search(index, length, count) {
      if (bestCount === pieces.length) return;
      if (budget.left <= 0) { interrupted = true; return; }
      budget.left -= 1;
      const upperLength = length + Math.min(remaining[index], space.reduce((sum, value) => sum + value, 0));
      if (upperLength < bestLength - 1e-8 || Math.abs(upperLength - bestLength) < 1e-8 && count + pieces.length - index <= bestCount) return;
      if (index === pieces.length) {
        if (length > bestLength + 1e-8 || Math.abs(length - bestLength) < 1e-8 && count > bestCount) {
          best = [...current];
          bestLength = length;
          bestCount = count;
        }
        return;
      }
      const piece = pieces[index];
      const tried = new Set();
      for (let bin = 0; bin < space.length; bin += 1) {
        const original = space[bin];
        if (tried.has(original)) continue;
        tried.add(original);
        const left = fittingCut(original, piece.length, kerf);
        if (left < 0) continue;
        current[index] = bin;
        space[bin] = left;
        search(index + 1, length + piece.length, count + 1);
        space[bin] = original;
      }
      current[index] = -1;
      search(index + 1, length, count);
    }

    search(0, 0, 0);
    return { assignments: best, exact: !interrupted || bestCount === pieces.length, improved: bestLength > greedyLength + 1e-8 || bestCount > greedyCount };
  }

  function recovery([stocks, demand, kerfText]) {
    const kerf = number(kerfText);
    if (!Number.isFinite(kerf) || kerf < 0) return invalid('Enter a non-negative cutting loss in millimetres.');
    const binRows = csv(stocks).filter(([label]) => !['stock id', 'offcut id'].includes(clean(label)));
    const jobRows = csv(demand).filter(([label]) => !['job', 'part'].includes(clean(label)));
    const bins = binRows.map(([id, material, length]) => ({ id, material, length: number(length), free: number(length), allocations: [] }));
    const jobs = jobRows.map(([id, material, length, qty]) => ({ id, material, length: number(length), qty: number(qty) }));
    const usable = bins.filter(bin => bin.id && bin.material && bin.length > 0);
    const validJobs = jobs.filter(job => job.id && job.material && job.length > 0 && Number.isSafeInteger(job.qty) && job.qty > 0);
    if (!usable.length || !validJobs.length) return invalid('Provide at least one valid offcut and one part to cut.');
    if (validJobs.reduce((sum, job) => sum + job.qty, 0) > 2000) return invalid('Limit each cutting plan to 2,000 requested pieces.');
    const budget = { left: 50000 };
    const unmatched = new Map();
    let reused = 0;
    let pieces = 0;
    let exact = true;
    let improved = false;
    const materialKey = value => clean(value).replace(/^aluminum\b/, 'aluminium');
    for (const material of new Set(validJobs.map(job => materialKey(job.material)))) {
      const offcuts = usable.filter(bin => materialKey(bin.material) === material);
      const requests = validJobs.filter(job => materialKey(job.material) === material)
        .sort((a, b) => b.length - a.length).flatMap(job => Array(job.qty).fill(job));
      const plan = planMaterial(offcuts, requests, kerf, budget);
      exact &&= plan.exact;
      improved ||= plan.improved;
      plan.assignments.forEach((index, i) => {
        const part = requests[i];
        if (index < 0) { unmatched.set(part, (unmatched.get(part) ?? 0) + 1); return; }
        const fit = offcuts[index];
        fit.free = fittingCut(fit.free, part.length, kerf);
        fit.allocations.push(`${part.id} (${part.length} mm)`);
        reused += part.length;
        pieces += 1;
      });
    }
    const used = usable.filter(bin => bin.allocations.length);
    const available = used.reduce((total, bin) => total + bin.length, 0);
    const utilization = available ? Math.round(reused / available * 100) : 0;
    const method = improved ? 'The optimizer found a better fit than the initial plan.' : exact ? 'The plan reuses the most total length under these constraints.' : 'The plan uses the best allocation found within the search limit.';
    const findings = [finding(`${reused.toLocaleString('en-IN')} mm allocated from offcuts`, `${pieces} pieces fit across ${used.length} offcuts. ${method}`, 'ok'),
      ...Array.from(unmatched, ([job, missing]) => finding(`${missing} × ${job.id} still needed`, `This plan leaves ${missing} requested ${job.length} mm ${job.material} piece(s) unallocated.`))];
    if (usable.length !== bins.length || validJobs.length !== jobs.length) findings.push(finding('Some material rows were skipped', 'Check that each row has an ID, material and positive dimensions or quantity.'));
    return result('Cutting plan calculated', `The plan allows ${kerf} mm of cutting loss whenever an offcut remains.`, findings,
      table(['Offcut', 'Material', 'Original length', 'Parts allocated', 'Remaining'], usable.map(bin => [bin.id, bin.material, `${bin.length} mm`, bin.allocations.join(', ') || 'Unused', `${Number(bin.free.toFixed(3))} mm`])),
      [['Material reused', `${reused.toLocaleString('en-IN')} mm`], ['Pieces allocated', pieces], ['Used-offcut utilization', `${utilization}%`]]);
  }

  const tools = { invoice, quotes, duplicate, compatibility: args => compare(args, 'compatibility'), orders, listing: args => compare(args, 'listing'), recovery, packaging: args => compare(args, 'packaging') };
  globalThis.RelayEngine = Object.freeze({ run: (id, values) => tools[id](values), readInvoice, compareValue });
})();
