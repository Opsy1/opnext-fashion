// Firestore (production DB) -> Google Sheet backup.
// ---------------------------------------------------------------------------
// Every write to the production `(default)` database is mirrored to a Google
// Sheet by POSTing to an Apps Script web app (see backup-receiver.gs). The demo
// database is pinned out below, so nothing here fires for demo data.
//
// Guarantees:
//   * Backup errors are swallowed - a failed backup never blocks or rolls back
//     the customer action that triggered it.
//   * Transient failures (network/timeout/5xx) are retried up to 3 times.
//   * Permanent failures (bad secret/contract/tab) are logged and abandoned.
//   * Deleted documents are ignored.

const { onDocumentCreated, onDocumentWritten } = require('firebase-functions/v2/firestore');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions');

const contract = require('./backupContract');

const SHEETS_WEBHOOK_URL = defineSecret('SHEETS_WEBHOOK_URL');
const SHEETS_WEBHOOK_SECRET = defineSecret('SHEETS_WEBHOOK_SECRET');

// Backup is inert until the two SHEETS_* secrets are attached in TRIGGER_OPTIONS
// below and set in Secret Manager, so the store runs normally while the Google
// Sheets mirror is being set up.
function backupConfigured() {
  return Boolean(SHEETS_WEBHOOK_URL.value() && SHEETS_WEBHOOK_SECRET.value());
}

const REGION = 'europe-west1';
const PRODUCTION_DATABASE = '(default)';
const REQUEST_TIMEOUT_MS = 15000;
const MAX_ATTEMPTS = 3;

// Error codes the receiver returns that will never succeed on retry.
const PERMANENT_ERRORS = new Set([
  'unauthorized',
  'contract_mismatch',
  'unknown_tab',
  'bad_request',
  'invalid_payload',
]);

// Global secrets are wired once the Sheets receiver (backup-receiver.gs) is in
// place. Until then, backup triggers deploy and run but idle harmlessly.
const TRIGGER_OPTIONS = {
  region: REGION,
  database: PRODUCTION_DATABASE,
  timeoutSeconds: 60,
  memory: '256MiB',
};

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Sends a single row. Never throws; returns { ok } or { ok:false, permanent }.
async function sendRow(payload) {
  const url = SHEETS_WEBHOOK_URL.value();
  let lastReason = 'unknown';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
        redirect: 'follow',
      });
      clearTimeout(timer);

      let body = null;
      try {
        body = await response.json();
      } catch (parseError) {
        body = null;
      }

      if (response.ok && body && body.ok === true) {
        return { ok: true };
      }

      const code = body && body.error;
      if (code && PERMANENT_ERRORS.has(code)) {
        return { ok: false, permanent: true, reason: code };
      }
      if (response.status >= 400 && response.status < 500) {
        return { ok: false, permanent: true, reason: `http_${response.status}` };
      }
      lastReason = `http_${response.status}${code ? `:${code}` : ''}`;
    } catch (error) {
      clearTimeout(timer);
      lastReason = error && error.message ? error.message : String(error);
    }

    if (attempt < MAX_ATTEMPTS) {
      await delay(400 * attempt + Math.floor(Math.random() * 200));
    }
  }
  return { ok: false, permanent: false, reason: lastReason };
}

async function backupRows(tabName, rows, sourceId) {
  if (!backupConfigured()) return;
  const secret = SHEETS_WEBHOOK_SECRET.value();
  for (const row of rows) {
    const payload = {
      contract: contract.CONTRACT_VERSION,
      secret,
      tab: tabName,
      id: row.id,
      record: row.record,
    };
    const result = await sendRow(payload);
    if (result.ok) continue;
    if (result.permanent) {
      logger.error('Sheets backup rejected (permanent)', {
        tab: tabName, id: row.id, reason: result.reason, source: sourceId,
      });
      return;
    }
    logger.warn('Sheets backup failed after retries', {
      tab: tabName, id: row.id, reason: result.reason, source: sourceId,
    });
  }
}

function eventTime(event) {
  return (event && event.time) || new Date().toISOString();
}

// ---- append tabs (immutable history) ---------------------------------------

exports.backupSale = onDocumentCreated(
  { ...TRIGGER_OPTIONS, document: 'sales/{saleId}' },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const rows = contract.salesRows(snap.data(), snap.id, eventTime(event));
    await backupRows('Sales', rows, `sales/${snap.id}`);
  },
);

exports.backupPurchase = onDocumentCreated(
  { ...TRIGGER_OPTIONS, document: 'purchases/{purchaseId}' },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const rows = contract.purchaseRows(snap.data(), snap.id, eventTime(event));
    await backupRows('Purchases', rows, `purchases/${snap.id}`);
  },
);

exports.backupSaleReturn = onDocumentCreated(
  { ...TRIGGER_OPTIONS, document: 'saleReturns/{returnId}' },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const rows = contract.saleReturnReversalRows(snap.data(), snap.id, eventTime(event));
    await backupRows('Reversals', rows, `saleReturns/${snap.id}`);
  },
);

// Purchase reversals are not their own document: `reversePurchase` flips
// status to 'reversed' on the purchase. Emit only on that transition.
exports.backupPurchaseReversal = onDocumentWritten(
  { ...TRIGGER_OPTIONS, document: 'purchases/{purchaseId}' },
  async (event) => {
    const change = event.data;
    if (!change) return;
    const before = change.before ? change.before.data() : null;
    const after = change.after ? change.after.data() : null;
    if (!after) return;
    if (before && before.status === 'reversed') return;
    if (after.status !== 'reversed') return;
    const rows = contract.purchaseReversalRows(after, change.after.id, eventTime(event));
    await backupRows('Reversals', rows, `purchases/${change.after.id}`);
  },
);

// ---- upsert tabs (current state) -------------------------------------------

exports.backupOrder = onDocumentWritten(
  { ...TRIGGER_OPTIONS, document: 'orders/{orderId}' },
  async (event) => {
    const change = event.data;
    if (!change || !change.after || !change.after.exists) return;
    const rows = contract.orderRows(change.after.data(), change.after.id, eventTime(event));
    await backupRows('Orders', rows, `orders/${change.after.id}`);
  },
);

exports.backupInventory = onDocumentWritten(
  { ...TRIGGER_OPTIONS, document: 'products/{productId}' },
  async (event) => {
    const change = event.data;
    if (!change || !change.after || !change.after.exists) return;
    const rows = contract.inventoryRows(change.after.data(), change.after.id, eventTime(event));
    await backupRows('Inventory', rows, `products/${change.after.id}`);
  },
);

exports.backupCustomer = onDocumentWritten(
  { ...TRIGGER_OPTIONS, document: 'users/{userId}' },
  async (event) => {
    const change = event.data;
    if (!change || !change.after || !change.after.exists) return;
    const rows = contract.customerRows(change.after.data(), change.after.id, eventTime(event));
    await backupRows('Customers', rows, `users/${change.after.id}`);
  },
);

exports.backupVendor = onDocumentWritten(
  { ...TRIGGER_OPTIONS, document: 'vendors/{vendorId}' },
  async (event) => {
    const change = event.data;
    if (!change || !change.after || !change.after.exists) return;
    const rows = contract.vendorRows(change.after.data(), change.after.id, eventTime(event));
    await backupRows('Vendors', rows, `vendors/${change.after.id}`);
  },
);

exports.backupPaymentAccounts = onDocumentWritten(
  { ...TRIGGER_OPTIONS, document: 'storeSettings/payment' },
  async (event) => {
    const change = event.data;
    if (!change || !change.after || !change.after.exists) return;
    const rows = contract.paymentAccountRows(change.after.data(), 'payment', eventTime(event));
    await backupRows('PaymentAccounts', rows, 'storeSettings/payment');
  },
);
