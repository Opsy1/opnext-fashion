// Single source of truth for the Firestore -> Google Sheet backup contract.
// ---------------------------------------------------------------------------
// The Apps Script receiver mirrors CONTRACT_VERSION + TABS below. Every tab has
// a mode:
//   append  -> rows are immutable history; resending the same id is ignored.
//   upsert  -> rows represent current state; resending the same id updates it.
//
// Column A in every tab is the row ID and is managed by the script. The `record`
// object built here holds *exactly* the tab's columns (no id, no extras). That
// invariant is enforced by `npm run check-backup`.

const CONTRACT_VERSION = 1;

const TABS = {
  Sales: {
    mode: 'append',
    columns: [
      'Date', 'Sale Ref', 'Source', 'Customer', 'Item', 'Variation',
      'Qty', 'Unit Price', 'Revenue', 'Cost', 'Payment Account', 'Processed By',
    ],
  },
  Purchases: {
    mode: 'append',
    columns: [
      'Date', 'Purchase Ref', 'Vendor', 'Item', 'Variation',
      'Qty', 'Unit Cost', 'Total Cost',
    ],
  },
  Reversals: {
    mode: 'append',
    columns: [
      'Date', 'Reversal Ref', 'Type', 'Original Ref', 'Item', 'Variation',
      'Qty', 'Amount',
    ],
  },
  Orders: {
    mode: 'upsert',
    columns: [
      'Date', 'Customer', 'Status', 'Total', 'Payment Status', 'Items Summary', 'Updated At',
    ],
  },
  Inventory: {
    mode: 'upsert',
    columns: [
      'Item', 'Variation', 'Qty In Stock', 'Price', 'Updated At',
    ],
  },
  Customers: {
    mode: 'upsert',
    columns: [
      'Name', 'Email', 'Phone', 'Signed Up', 'Updated At',
    ],
  },
  Vendors: {
    mode: 'upsert',
    columns: [
      'Name', 'Phone', 'Email', 'Updated At',
    ],
  },
  PaymentAccounts: {
    mode: 'upsert',
    columns: [
      'Name', 'Type', 'Status', 'Updated At',
    ],
  },
};

function tabNames() {
  return Object.keys(TABS);
}

function tabModes() {
  const out = {};
  for (const name of tabNames()) out[name] = TABS[name].mode;
  return out;
}

// ---- value helpers ---------------------------------------------------------

function text(value) {
  return value === null || value === undefined ? '' : String(value);
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function money(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

// Accepts a Firestore Timestamp, Date, ISO string, epoch millis, or nothing and
// returns an ISO 8601 string. Mixed date types exist across collections
// (products.createdAt is epoch millis, users.createdAt is an ISO string, most
// others are Timestamps), so everything is normalized here.
function iso(value, fallback = '') {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value.toDate === 'function') {
    const d = value.toDate();
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value.toISOString();
  }
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toISOString();
  }
  return fallback;
}

// Matches the short reference the app shows to staff, e.g. #G7H8I9J0.
function shortRef(id) {
  return id ? `#${String(id).slice(-8).toUpperCase()}` : '';
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function variantLabel(variant, attributeOrder) {
  const attributes = variant && variant.attributes ? variant.attributes : {};
  const order = list(attributeOrder);
  const keys = order
    .concat(Object.keys(attributes).filter((k) => !order.includes(k)));
  const parts = keys
    .filter((k) => attributes[k] !== null && attributes[k] !== undefined && attributes[k] !== '')
    .map((k) => `${k}: ${attributes[k]}`);
  const label = parts.join(' / ');
  return label || (variant && variant.label ? String(variant.label) : 'Standard');
}

// ---- row builders ----------------------------------------------------------
// Each builder returns [{ id, record }]; record keys must equal TABS[tab].columns.

// Sales: one row per line item. `nowIso` is the trigger/event time.
function salesRows(data, id, nowIso) {
  const doc = data || {};
  return list(doc.items).map((item, index) => {
    const qty = num(item.quantity);
    const unitPrice = num(item.price);
    const hasCost = item.unitCost !== null && item.unitCost !== undefined
      && Number.isFinite(Number(item.unitCost));
    return {
      id: `${id}-${index + 1}`,
      record: {
        'Date': iso(doc.createdAt),
        'Sale Ref': shortRef(id),
        'Source': doc.source === 'online_order' ? 'Online' : 'Walk-in',
        'Customer': text(doc.customerName),
        'Item': text(item.name),
        'Variation': text(item.variantLabel),
        'Qty': qty,
        'Unit Price': money(unitPrice),
        'Revenue': money(unitPrice * qty),
        'Cost': hasCost ? money(num(item.unitCost) * qty) : '',
        'Payment Account': text(doc.paymentAccountName),
        'Processed By': text(doc.completedByName),
      },
    };
  });
}

// Purchases: one row per line item.
function purchaseRows(data, id, nowIso) {
  const doc = data || {};
  return list(doc.items).map((item, index) => {
    const qty = num(item.quantity);
    const unitCost = num(item.unitCost);
    return {
      id: `${id}-${index + 1}`,
      record: {
        'Date': iso(doc.receivedAt),
        'Purchase Ref': shortRef(id),
        'Vendor': text(doc.vendorName || doc.supplier),
        'Item': text(item.productName || item.name),
        'Variation': text(item.variantLabel),
        'Qty': qty,
        'Unit Cost': money(unitCost),
        'Total Cost': money(unitCost * qty),
      },
    };
  });
}

// Reversals (sale side): fed by created `saleReturns` documents.
function saleReturnReversalRows(data, id, nowIso) {
  const doc = data || {};
  return list(doc.items).map((item, index) => {
    const qty = num(item.quantity);
    return {
      id: `${id}-${index + 1}`,
      record: {
        'Date': iso(doc.createdAt),
        'Reversal Ref': shortRef(id),
        'Type': 'Sale return',
        'Original Ref': shortRef(doc.saleId),
        'Item': text(item.name),
        'Variation': text(item.variantLabel),
        'Qty': qty,
        'Amount': money(num(item.price) * qty),
      },
    };
  });
}

// Reversals (purchase side): `purchases` documents whose status flips to
// 'reversed'. IDs are stable so a re-emit is deduped by the script.
function purchaseReversalRows(data, id, nowIso) {
  const doc = data || {};
  return list(doc.items).map((item, index) => {
    const qty = num(item.quantity);
    const unitCost = num(item.unitCost);
    return {
      id: `${id}-rev-${index + 1}`,
      record: {
        'Date': iso(doc.reversedAt, nowIso || ''),
        'Reversal Ref': shortRef(id),
        'Type': 'Purchase reversal',
        'Original Ref': shortRef(id),
        'Item': text(item.productName || item.name),
        'Variation': text(item.variantLabel),
        'Qty': qty,
        'Amount': money(unitCost * qty),
      },
    };
  });
}

// Orders: exactly one row per order.
function orderRows(data, id, nowIso) {
  const doc = data || {};
  const summary = list(doc.items)
    .map((item) => `${num(item.quantity)}x ${text(item.name)}`)
    .join(', ');
  return [{
    id,
    record: {
      'Date': iso(doc.createdAt),
      'Customer': text(doc.customerName || doc.email),
      'Status': text(doc.status),
      'Total': money(doc.total),
      'Payment Status': text(doc.paymentStatus),
      'Items Summary': summary,
      'Updated At': iso(doc.updatedAt, iso(doc.createdAt, nowIso || '')),
    },
  }];
}

// Inventory: one row per product variant (or one 'Standard' row when the
// product has no variants). Updated At uses the event time because products
// do not store an updatedAt field.
function inventoryRows(data, id, nowIso) {
  const doc = data || {};
  const updated = iso(doc.updatedAt, nowIso || '');
  const variants = list(doc.variants);
  if (variants.length) {
    return variants.map((variant) => ({
      id: `${id}-${text(variant && variant.id) || 'variant'}`,
      record: {
        'Item': text(doc.name),
        'Variation': variantLabel(variant, doc.variationAttributes),
        'Qty In Stock': num(variant && variant.stock),
        'Price': money(num(doc.price) + num(variant && variant.priceModifier)),
        'Updated At': updated,
      },
    }));
  }
  return [{
    id: `${id}-standard`,
    record: {
      'Item': text(doc.name),
      'Variation': 'Standard',
      'Qty In Stock': num(doc.stock),
      'Price': money(doc.price),
      'Updated At': updated,
    },
  }];
}

// Customers: `users` collection. No updatedAt field exists, so Updated At falls
// back to lastLoginAt then createdAt.
function customerRows(data, id, nowIso) {
  const doc = data || {};
  return [{
    id,
    record: {
      'Name': text(doc.fullName || doc.displayName),
      'Email': text(doc.email),
      'Phone': text(doc.phoneNumber || doc.phone),
      'Signed Up': iso(doc.createdAt),
      'Updated At': iso(doc.lastLoginAt, iso(doc.createdAt, nowIso || '')),
    },
  }];
}

// Vendors.
function vendorRows(data, id, nowIso) {
  const doc = data || {};
  return [{
    id,
    record: {
      'Name': text(doc.name),
      'Phone': text(doc.phone),
      'Email': text(doc.email),
      'Updated At': iso(doc.updatedAt, iso(doc.createdAt, nowIso || '')),
    },
  }];
}

// Payment accounts: one row per bank account in storeSettings/payment.
function paymentAccountRows(data, id, nowIso) {
  const doc = data || {};
  const accounts = list(doc.bankAccounts).length
    ? doc.bankAccounts
    : (doc.accountNumber || doc.bankName
      ? [{ id: 'primary', bankName: doc.bankName, enabled: true }]
      : []);
  const updated = iso(doc.updatedAt, nowIso || '');
  return accounts.map((account) => ({
    id: text(account && account.id) || 'primary',
    record: {
      'Name': text(account && account.bankName),
      'Type': 'Bank transfer',
      'Status': account && account.enabled === false ? 'Disabled' : 'Enabled',
      'Updated At': updated,
    },
  }));
}

// ---- sample data (used by check-backup) ------------------------------------

function buildSampleRows() {
  const now = new Date('2026-01-01T00:00:00.000Z').toISOString();
  const rows = [];
  const add = (tab, built) => built.forEach((row) => rows.push({ tab, id: row.id, record: row.record }));

  add('Sales', salesRows({
    createdAt: now, source: 'manual', customerName: 'Ada', paymentAccountName: 'Opay',
    completedByName: 'Staff',
    items: [{ name: 'Jeans', variantLabel: 'Black / M', quantity: 2, price: 5000, unitCost: 3000 }],
  }, 'sale1234567890', now));

  add('Purchases', purchaseRows({
    receivedAt: now, vendorName: 'Vendor',
    items: [{ productName: 'Jeans', variantLabel: 'Black / M', quantity: 5, unitCost: 2500 }],
  }, 'purchase123456', now));

  add('Reversals', saleReturnReversalRows({
    createdAt: now, saleId: 'sale1234567890',
    items: [{ name: 'Jeans', variantLabel: 'Black / M', quantity: 1, price: 5000 }],
  }, 'return12345678', now));

  add('Reversals', purchaseReversalRows({
    reversedAt: now,
    items: [{ productName: 'Jeans', variantLabel: 'Black / M', quantity: 1, unitCost: 2500 }],
  }, 'purchase123456', now));

  add('Orders', orderRows({
    createdAt: now, customerName: 'Ada', status: 'pending', total: 5000,
    paymentStatus: 'awaiting_payment', items: [{ quantity: 1, name: 'Jeans' }],
  }, 'order12345678', now));

  add('Inventory', inventoryRows({
    name: 'Jeans', price: 5000, variationAttributes: ['Color', 'Size'],
    variants: [{ id: 'v1', attributes: { Color: 'Black', Size: 'M' }, stock: 3, priceModifier: 0 }],
  }, 'prod12345678', now));

  add('Inventory', inventoryRows({ name: 'Cap', price: 2000, stock: 4 }, 'prod99999999', now));

  add('Customers', customerRows({
    fullName: 'Ada', email: 'ada@example.com', phoneNumber: '08030000000',
    createdAt: now, lastLoginAt: now,
  }, 'user12345678', now));

  add('Vendors', vendorRows({
    name: 'Vendor', phone: '08030000000', email: 'vendor@example.com',
    createdAt: now, updatedAt: now,
  }, 'vendor12345678', now));

  add('PaymentAccounts', paymentAccountRows({
    bankAccounts: [{ id: 'bank_1', bankName: 'Opay', enabled: true }],
  }, 'payment', now));

  return rows;
}

module.exports = {
  CONTRACT_VERSION,
  TABS,
  tabNames,
  tabModes,
  buildSampleRows,
  salesRows,
  purchaseRows,
  saleReturnReversalRows,
  purchaseReversalRows,
  orderRows,
  inventoryRows,
  customerRows,
  vendorRows,
  paymentAccountRows,
};
