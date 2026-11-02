const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { setGlobalOptions } = require('firebase-functions/v2');

setGlobalOptions({ region: 'europe-west1' });

const app = initializeApp();
const FIRESTORE_DATABASES = {
  default: getFirestore(app),
  demo: getFirestore(app, 'demo'),
};
const OWNER_EMAIL = 'opefayemi1@gmail.com';
const STAFF_ROLES = new Set(['manager', 'attendant']);
const projectId = process.env.GCLOUD_PROJECT;
const PRODUCT_IMAGE_ORIGINS = new Set([
  `https://${projectId}.web.app`,
  `https://${projectId}.firebaseapp.com`,
  'https://lamladstore.com',
  'https://www.lamladstore.com',
  'https://demolamladstore.web.app',
  'https://demolamladstore.firebaseapp.com',
  'https://demolamladstore.com',
  'https://www.demolamladstore.com',
  'http://localhost:3000',
]);

// The demo and production hosting sites share this project's Cloud Functions
// but keep their data in different Firestore databases. Route every request to
// the database that matches the site it came from, defaulting to production.
function databaseFor(request) {
  const origin = String(
    request?.rawRequest?.headers?.origin
      || request?.rawRequest?.headers?.referer
      || (typeof request?.get === 'function' ? request.get('origin') || '' : '')
      || '',
  ).toLowerCase();
  return origin.includes('demolamladstore')
    ? FIRESTORE_DATABASES.demo
    : FIRESTORE_DATABASES.default;
}

async function resolveRole(db, uid, token = {}) {
  if (token.email === OWNER_EMAIL) return 'manager';
  if (token.manager === true) return 'manager';
  if (token.attendant === true) return 'attendant';
  const staff = await db.doc(`staff/${uid}`).get();
  if (staff.exists && STAFF_ROLES.has(staff.get('role'))) return staff.get('role');
  return 'customer';
}

async function requireRole(request, roles) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  const db = databaseFor(request);
  const role = await resolveRole(db, request.auth.uid, request.auth.token);
  if (!roles.includes(role)) throw new HttpsError('permission-denied', 'Your staff role cannot perform this action.');
  return { uid: request.auth.uid, role };
}

function actorName(request, actor) {
  return String(request.auth?.token?.name || request.auth?.token?.email || `Staff ${actor.uid.slice(-6)}`);
}

// Walk-in sales are open to managers and to attendants a manager has
// explicitly granted sales access to via the staff console.
async function requireSalesAccess(request) {
  const actor = await requireRole(request, ['manager', 'attendant']);
  if (actor.role === 'manager') return actor;
  if (request.auth.token.canSell === true) return actor;
  const db = databaseFor(request);
  const staff = await db.doc(`staff/${request.auth.uid}`).get();
  if (staff.exists && staff.get('canSell') === true) return actor;
  throw new HttpsError('permission-denied', 'You have not been given permission to record sales.');
}

function knownUnitCostOf(product, item) {
  if (item.variantId) {
    const variant = (product.variants || []).find((entry) => entry.id === item.variantId);
    const variantCost = Number(variant?.costPrice);
    if (Number.isFinite(variantCost)) return variantCost;
  }
  const productCost = Number(product.costPrice);
  return Number.isFinite(productCost) ? productCost : null;
}

function unitCostOf(product, item) {
  return knownUnitCostOf(product, item) ?? 0;
}

function recordItemCosts(items, products) {
  return items.map((item) => {
    const product = products.get(item.productId);
    const unitCost = product ? knownUnitCostOf(product, item) : null;
    return unitCost == null ? item : { ...item, unitCost };
  });
}

function costSummary(total, costTotal) {
  const margin = total - costTotal;
  return {
    costTotal: Number(costTotal.toFixed(2)),
    margin: Number(margin.toFixed(2)),
    marginPercent: total > 0 ? Number(((margin / total) * 100).toFixed(2)) : null,
  };
}

async function resolvePaymentTender(db, paymentMethod, paymentAccountId) {
  if (paymentMethod === 'cash') return { paymentMethod, paymentAccountId: null, paymentAccountName: 'Cash' };

  const settings = await db.doc('storeSettings/payment').get();
  const settingsData = settings.exists ? settings.data() : {};
  const accounts = Array.isArray(settingsData.bankAccounts) && settingsData.bankAccounts.length
    ? settingsData.bankAccounts
    : (settingsData.accountNumber || settingsData.bankName
      ? [{ id: 'primary', bankName: settingsData.bankName, accountName: settingsData.accountName, accountNumber: settingsData.accountNumber }]
      : []);
  const account = accounts.find((entry) => entry && entry.id === paymentAccountId && entry.enabled !== false);
  if (!account) {
    const firstAccount = accounts.find((entry) => entry && entry.enabled !== false);
    if (!firstAccount) throw new HttpsError('failed-precondition', 'The store has no bank account configured for transfers yet.');
    throw new HttpsError('failed-precondition', 'Choose which bank account received this transfer.');
  }

  return {
    paymentMethod: 'bank_transfer',
    paymentAccountId: account.id,
    paymentAccountName: String(account.bankName || 'Bank transfer'),
  };
}

function quantityOf(value) {
  return Math.max(0, Math.floor(Number(value) || 0));
}

function getUnitPrice(product, item) {
  const price = Number(product.price) || 0;
  if (!item.variantId) throw new HttpsError('failed-precondition', `${item.name}: select a configured variation before confirming this sale.`);
  const variant = (product.variants || []).find((entry) => entry.id === item.variantId);
  if (!variant) throw new HttpsError('failed-precondition', `${item.name}: the selected variation no longer exists. Configure inventory and retry.`);
  const attributes = variant.attributes || {
    ...(variant.color ? { Color: variant.color } : {}),
    ...(variant.size ? { Size: variant.size } : {}),
  };
  const stableAttributes = (value) => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))));
  if (item.variantAttributes && stableAttributes(item.variantAttributes) !== stableAttributes(attributes)) {
    throw new HttpsError('failed-precondition', `${item.name}: the selected variation changed. Review the order.`);
  }
  if (Math.abs(price - Number(item.price)) > 0.01) {
    throw new HttpsError('failed-precondition', `${item.name}: the price changed. Review the order.`);
  }
  return price;
}

function changeStock(product, item, delta) {
  const quantity = quantityOf(item.quantity);
  if (quantity < 1) throw new HttpsError('invalid-argument', 'Sale quantities must be at least one.');
  if (delta < 0 && product.status === 'inactive') throw new HttpsError('failed-precondition', `${item.name} is inactive and cannot be sold.`);
  if (item.variantId) {
    const variants = [...(product.variants || [])];
    const index = variants.findIndex((entry) => entry.id === item.variantId);
    if (index < 0) throw new HttpsError('failed-precondition', `${item.name}: variant not found.`);
    const nextStock = quantityOf(variants[index].stock) + delta * quantity;
    if (nextStock < 0) throw new HttpsError('failed-precondition', `${item.name} (${item.variantLabel || variants[index].label}) has insufficient stock.`);
    variants[index] = { ...variants[index], stock: nextStock };
    const stock = variants.reduce((sum, entry) => sum + quantityOf(entry.stock), 0);
    return { variants, stock, isAvailable: stock > 0 };
  }

  if (delta < 0) throw new HttpsError('failed-precondition', `${item.name}: configure variation-level inventory before selling this item.`);
  const stock = quantityOf(product.stock) + delta * quantity;
  if (stock < 0) throw new HttpsError('failed-precondition', `${item.name} has insufficient stock.`);
  return { stock, isAvailable: stock > 0 };
}

const money = (value) => `₦${Number(value || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Alerts every admin the moment a customer places an order, so nobody has to
// keep refreshing the orders screen to notice new sales. Exported for every
// configured database so demo and production receive their own notifications.
function notifyNewOrderHandler(firestore) {
  return async (event) => {
    const order = event.data?.data();
    if (!order) return;
    const itemCount = (order.items || []).reduce((sum, item) => sum + quantityOf(item.quantity), 0);
    const who = order.customerName || order.email || 'A customer';

    await firestore.collection('notifications').add({
      type: 'new_order',
      title: 'New order received',
      body: `${who} · ${itemCount} ${itemCount === 1 ? 'item' : 'items'} · ${money(order.total)}`,
      orderId: event.params.orderId,
      createdAt: FieldValue.serverTimestamp(),
    });
  };
}

exports.notifyNewOrder = onDocumentCreated('orders/{orderId}', notifyNewOrderHandler(FIRESTORE_DATABASES.default));
exports.notifyNewOrderDemo = onDocumentCreated({ document: 'orders/{orderId}', database: 'demo' }, notifyNewOrderHandler(FIRESTORE_DATABASES.demo));

// Keep customer order history available for two months, then remove expired
// order documents while leaving the separate sales ledger intact.
async function deleteExpiredOrdersFrom(firestore) {
  const now = new Date();
  const dayOfMonth = now.getUTCDate();
  const cutoff = new Date(now);
  cutoff.setUTCDate(1);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 2);
  const daysInTargetMonth = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate();
  cutoff.setUTCDate(Math.min(dayOfMonth, daysInTargetMonth));
  const cutoffTimestamp = Timestamp.fromDate(cutoff);
  let deleted = 0;

  while (true) {
    const expired = await firestore.collection('orders')
      .where('createdAt', '<', cutoffTimestamp)
      .orderBy('createdAt', 'asc')
      .limit(400)
      .get();
    if (expired.empty) break;
    const batch = firestore.batch();
    expired.docs.forEach((order) => batch.delete(order.ref));
    await batch.commit();
    deleted += expired.size;
  }

  return { deleted, cutoff: cutoff.toISOString() };
}

exports.deleteExpiredOrders = onSchedule({ schedule: 'every day 02:00', timeZone: 'Africa/Lagos' }, async () => {
  const results = {};
  for (const [databaseId, firestore] of Object.entries(FIRESTORE_DATABASES)) {
    results[databaseId] = await deleteExpiredOrdersFrom(firestore);
    console.info(`[${databaseId}] Deleted ${results[databaseId].deleted} orders older than ${results[databaseId].cutoff}.`);
  }
  return results;
});

exports.recordSale = onCall(async (request) => {
  const actor = await requireSalesAccess(request);
  const db = databaseFor(request);
  const items = Array.isArray(request.data?.items) ? request.data.items : [];
  if (items.length === 0) throw new HttpsError('invalid-argument', 'Add at least one item to the sale.');

  const tender = await resolvePaymentTender(
    db,
    request.data?.paymentMethod === 'cash' ? 'cash' : 'bank_transfer',
    request.data?.paymentAccountId,
  );
  const customerName = String(request.data?.customerName || '').trim();
  const adjustment = request.data?.adjustment || {};
  const adjustmentType = ['discount', 'surcharge'].includes(adjustment.type) ? adjustment.type : 'none';
  const adjustmentAmount = Number(adjustment.amount || 0);
  const adjustmentReason = String(adjustment.reason || '').trim();
  if (!Number.isFinite(adjustmentAmount) || adjustmentAmount < 0 || adjustmentAmount > 1000000000) {
    throw new HttpsError('invalid-argument', 'Price adjustment amount is invalid.');
  }
  if (adjustmentType !== 'none' && !adjustmentReason) {
    throw new HttpsError('invalid-argument', 'Enter a reason for the discount or surcharge.');
  }
  const productRefs = [...new Set(items.map((item) => item.productId))].map((id) => db.doc(`products/${id}`));
  const saleRef = db.collection('sales').doc();

  await db.runTransaction(async (transaction) => {
    const snapshots = new Map();
    for (const ref of productRefs) {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw new HttpsError('not-found', 'A product in this sale no longer exists.');
      snapshots.set(ref.id, snapshot.data());
    }

    const updated = new Map();
    let subtotal = 0;
    let costTotal = 0;
    for (const item of items) {
      const product = updated.get(item.productId) || snapshots.get(item.productId);
      if (!product) throw new HttpsError('not-found', 'A product in this sale could not be loaded.');
      const quantity = quantityOf(item.quantity);
      subtotal += getUnitPrice(product, item) * quantity;
      costTotal += unitCostOf(product, item) * quantity;
      updated.set(item.productId, { ...product, ...changeStock(product, item, -1) });
    }

    for (const [productId, product] of updated) {
      transaction.update(db.doc(`products/${productId}`), {
        ...(product.variants ? { variants: product.variants } : {}),
        stock: product.stock,
        isAvailable: product.isAvailable,
      });
    }

    const boundedAdjustment = adjustmentType === 'discount' ? Math.min(subtotal, adjustmentAmount) : adjustmentType === 'surcharge' ? adjustmentAmount : 0;
    const discountTotal = adjustmentType === 'discount' ? boundedAdjustment : 0;
    const surchargeTotal = adjustmentType === 'surcharge' ? boundedAdjustment : 0;
    const total = Math.max(0, subtotal - discountTotal + surchargeTotal);
    const now = FieldValue.serverTimestamp();
    transaction.create(saleRef, {
      userId: null,
      customerName,
      items: recordItemCosts(items, snapshots),
      subtotal: Number(subtotal.toFixed(2)),
      discountTotal: Number(discountTotal.toFixed(2)),
      surchargeTotal: Number(surchargeTotal.toFixed(2)),
      adjustmentType,
      adjustmentReason: adjustmentType === 'none' ? '' : adjustmentReason,
      total: Number(total.toFixed(2)),
      ...costSummary(total, costTotal),
      ...tender,
      paymentStatus: 'confirmed',
      status: 'completed',
      source: 'manual',
      createdAt: now,
      completedAt: now,
      completedBy: actor.uid,
      completedByName: actorName(request, actor),
    });
  });

  return { saleId: saleRef.id };
});

exports.setStaffRole = onCall(async (request) => {
  await requireRole(request, ['manager']);
  const db = databaseFor(request);
  const email = String(request.data?.email || '').trim().toLowerCase();
  const role = request.data?.role;
  if (!email || !['attendant', 'manager', 'customer'].includes(role)) {
    throw new HttpsError('invalid-argument', 'Provide a valid staff email and role.');
  }
  if (email === OWNER_EMAIL) throw new HttpsError('failed-precondition', 'The owner role cannot be changed.');
  const canSell = request.data?.canSell === true && role !== 'customer';

  let targetUser;
  try {
    targetUser = await getAuth().getUserByEmail(email);
  } catch {
    throw new HttpsError('not-found', 'Create this account first, then assign its role.');
  }

  const claims = { ...targetUser.customClaims };
  delete claims.manager;
  delete claims.attendant;
  delete claims.canSell;
  if (role === 'manager') claims.manager = true;
  if (role === 'attendant') claims.attendant = true;
  if (canSell) claims.canSell = true;
  await getAuth().setCustomUserClaims(targetUser.uid, claims);
  await db.doc(`staff/${targetUser.uid}`).set({ uid: targetUser.uid, email, displayName: targetUser.displayName || '', role, canSell, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { uid: targetUser.uid, email, role, canSell };
});

exports.completeOrder = onCall(async (request) => {
  const actor = await requireRole(request, ['manager', 'attendant']);
  const db = databaseFor(request);
  const orderId = String(request.data?.orderId || '');
  if (!orderId) throw new HttpsError('invalid-argument', 'An order reference is required.');

  const orderRef = db.doc(`orders/${orderId}`);
  const saleRef = db.collection('sales').doc();
  await db.runTransaction(async (transaction) => {
    const orderSnapshot = await transaction.get(orderRef);
    if (!orderSnapshot.exists) throw new HttpsError('not-found', 'Order not found.');
    const order = orderSnapshot.data();
    if (order.status !== 'pending' && order.status !== 'awaiting_payment') {
      throw new HttpsError('failed-precondition', 'This order has already been processed.');
    }
    if (request.data?.paymentConfirmed !== true) {
      throw new HttpsError('failed-precondition', 'Confirm that payment was received before approving the order.');
    }
    if (Number(order.refundDue || 0) > 0) {
      throw new HttpsError('failed-precondition', 'Send the customer the recorded refund amount before approving this adjusted order.');
    }
    const items = order.items || [];
    if (!items.length) throw new HttpsError('failed-precondition', 'This order has no items.');
    const productRefs = [...new Set(items.map((item) => item.productId))].map((id) => db.doc(`products/${id}`));
    const snapshots = new Map();
    for (const ref of productRefs) {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw new HttpsError('not-found', 'A product in this order no longer exists.');
      snapshots.set(ref.id, snapshot.data());
    }
    const updated = new Map();
    let total = 0;
    let costTotal = 0;
    for (const item of items) {
      const product = updated.get(item.productId) || snapshots.get(item.productId);
      total += getUnitPrice(product, item) * quantityOf(item.quantity);
      costTotal += unitCostOf(product, item) * quantityOf(item.quantity);
      updated.set(item.productId, { ...product, ...changeStock(product, item, -1) });
    }
    if (Math.abs(total - Number(order.total)) > 0.01) throw new HttpsError('failed-precondition', 'The order total no longer matches the current price.');

    for (const [productId, product] of updated) {
      transaction.update(db.doc(`products/${productId}`), {
        ...(product.variants ? { variants: product.variants } : {}),
        stock: product.stock,
        isAvailable: product.isAvailable,
      });
    }
    const now = FieldValue.serverTimestamp();
    transaction.create(saleRef, {
      orderId,
      userId: order.userId || null,
      customerName: order.customerName || order.email || '',
      items: recordItemCosts(items, snapshots),
      total,
      ...costSummary(total, costTotal),
      paymentMethod: order.paymentMethod || 'bank_transfer',
      paymentAccountId: order.paymentAccountId || null,
      paymentAccountName: order.paymentMethod === 'cash' ? 'Cash' : (order.paymentAccountName || null),
      paymentStatus: Number(order.refundPaid || 0) > 0 ? 'partially_refunded' : 'confirmed',
      status: 'completed',
      source: 'online_order',
      createdAt: now,
      completedAt: now,
      completedBy: actor.uid,
      completedByName: actorName(request, actor),
    });
    transaction.update(orderRef, {
      status: 'processing',
      fulfillmentStatus: 'packing',
      paymentStatus: Number(order.refundPaid || 0) > 0 ? 'partially_refunded' : 'confirmed',
      saleId: saleRef.id,
      completedAt: now,
      completedBy: actor.uid,
      completedByName: actorName(request, actor),
      updatedBy: actor.uid,
      updatedByName: actorName(request, actor),
      updatedAt: now,
    });
  });
  return { saleId: saleRef.id };
});

// Managers can adjust quantities or remove lines from an unpaid or pending
// online order after agreeing the change with the customer. Inventory and
// prices are checked again transactionally before saving the revised total.
exports.revisePendingOrder = onCall(async (request) => {
  const actor = await requireRole(request, ['manager']);
  const db = databaseFor(request);
  const orderId = String(request.data?.orderId || '');
  const requestedQuantities = request.data?.quantities;
  if (!orderId || !Array.isArray(requestedQuantities)) {
    throw new HttpsError('invalid-argument', 'An order and revised item quantities are required.');
  }

  const orderRef = db.doc(`orders/${orderId}`);
  let revisedTotal = 0;
  let removedLines = 0;
  let refundDueResult = 0;
  await db.runTransaction(async (transaction) => {
    revisedTotal = 0;
    removedLines = 0;
    refundDueResult = 0;
    const orderSnapshot = await transaction.get(orderRef);
    if (!orderSnapshot.exists) throw new HttpsError('not-found', 'Order not found.');
    const order = orderSnapshot.data();
    if (order.status !== 'pending') throw new HttpsError('failed-precondition', 'Only pending orders can be adjusted.');
    const items = Array.isArray(order.items) ? order.items : [];
    if (requestedQuantities.length !== items.length) throw new HttpsError('invalid-argument', 'The order lines changed. Refresh and try again.');

    const quantities = requestedQuantities.map((value, index) => {
      const quantity = Number(value);
      if (!Number.isInteger(quantity) || quantity < 0 || quantity > quantityOf(items[index].quantity)) {
        throw new HttpsError('invalid-argument', 'Adjusted quantities must be whole numbers between zero and the ordered quantity.');
      }
      return quantity;
    });
    if (!quantities.some((quantity) => quantity > 0)) throw new HttpsError('failed-precondition', 'Keep at least one item on the order.');

    const productRefs = [...new Set(items.map((item) => item.productId))].map((id) => db.doc(`products/${id}`));
    const products = new Map();
    for (const ref of productRefs) {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw new HttpsError('not-found', 'A product in this order no longer exists.');
      products.set(ref.id, snapshot.data());
    }

    const variantTotals = new Map();
    const nextItems = items.map((item, index) => {
      const quantity = quantities[index];
      if (quantity === 0) removedLines += 1;
      if (quantity > 0) {
        const product = products.get(item.productId);
        const price = getUnitPrice(product, item);
        revisedTotal += price * quantity;
        if (item.variantId) {
          const key = `${item.productId}:${item.variantId}`;
          variantTotals.set(key, (variantTotals.get(key) || 0) + quantity);
        }
      }
      return { ...item, quantity };
    }).filter((item) => item.quantity > 0);

    for (const [key, quantity] of variantTotals) {
      const [productId, variantId] = key.split(':');
      const product = products.get(productId);
      const variant = (product.variants || []).find((entry) => entry.id === variantId);
      if (!variant || product.status === 'inactive' || quantityOf(variant.stock) < quantity) {
        throw new HttpsError('failed-precondition', `${product.name}: the reduced quantity still exceeds available stock.`);
      }
    }

    const oldTotal = Number(order.total || 0);
    revisedTotal = Number(revisedTotal.toFixed(2));
    if (revisedTotal > oldTotal + 0.01) throw new HttpsError('failed-precondition', 'An adjustment cannot increase the order total.');
    const wasPaid = ['confirmed', 'refund_due', 'partially_refunded'].includes(order.paymentStatus) || Number(order.refundPaid || 0) > 0;
    const originalTotal = wasPaid ? Number(order.originalTotal ?? oldTotal) : revisedTotal;
    const refundPaid = Number(order.refundPaid || 0);
    const refundDue = wasPaid ? Number(Math.max(0, originalTotal - revisedTotal - refundPaid).toFixed(2)) : 0;
    refundDueResult = refundDue;
    const now = FieldValue.serverTimestamp();
    transaction.update(orderRef, {
      items: nextItems,
      total: revisedTotal,
      originalTotal,
      refundDue,
      refundStatus: refundDue > 0 ? 'due' : (refundPaid > 0 ? 'refunded' : null),
      paymentStatus: refundDue > 0 ? 'refund_due' : (refundPaid > 0 ? 'partially_refunded' : order.paymentStatus),
      lastAdjustedAt: now,
      lastAdjustedBy: actor.uid,
      adjustmentHistory: [...(Array.isArray(order.adjustmentHistory) ? order.adjustmentHistory : []), {
        previousTotal: oldTotal,
        revisedTotal,
        refundDue,
        quantities,
        adjustedBy: actor.uid,
        adjustedAt: new Date(),
      }],
      updatedAt: now,
    });
  });
  return { orderId, total: revisedTotal, refundDue: refundDueResult, removedLines };
});

exports.confirmOrderRefund = onCall(async (request) => {
  const actor = await requireRole(request, ['manager']);
  const db = databaseFor(request);
  const orderId = String(request.data?.orderId || '');
  if (!orderId) throw new HttpsError('invalid-argument', 'An order reference is required.');
  const orderRef = db.doc(`orders/${orderId}`);
  let refundPaid = 0;
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(orderRef);
    if (!snapshot.exists) throw new HttpsError('not-found', 'Order not found.');
    const order = snapshot.data();
    if (order.status !== 'pending' || order.paymentStatus !== 'refund_due' || Number(order.refundDue || 0) <= 0) {
      throw new HttpsError('failed-precondition', 'This order has no pending refund to confirm.');
    }
    refundPaid = Number(order.refundPaid || 0) + Number(order.refundDue);
    transaction.update(orderRef, {
      refundPaid: Number(refundPaid.toFixed(2)),
      refundDue: 0,
      refundStatus: 'refunded',
      refundConfirmedAt: FieldValue.serverTimestamp(),
      refundConfirmedBy: actor.uid,
      paymentStatus: 'partially_refunded',
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  return { orderId, refundPaid };
});

exports.updateOrderFulfillment = onCall(async (request) => {
  const actor = await requireRole(request, ['manager', 'attendant']);
  const db = databaseFor(request);
  const orderId = String(request.data?.orderId || '');
  const status = request.data?.status;
  if (!orderId || status !== 'dispatched') {
    throw new HttpsError('invalid-argument', 'Provide an order and a valid fulfillment status.');
  }
  const orderRef = db.doc(`orders/${orderId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(orderRef);
    if (!snapshot.exists) throw new HttpsError('not-found', 'Order not found.');
    if (snapshot.get('status') !== 'processing') throw new HttpsError('failed-precondition', 'Only approved orders can be packed or dispatched.');
    const current = snapshot.get('fulfillmentStatus') || 'packing';
    if (current !== 'packing') throw new HttpsError('failed-precondition', `This order is already ${current}.`);
    transaction.update(orderRef, { fulfillmentStatus: status, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid });
  });
  return { orderId, status };
});

exports.cancelPendingOrder = onCall(async (request) => {
  const actor = await requireRole(request, ['manager', 'attendant']);
  const db = databaseFor(request);
  const orderId = String(request.data?.orderId || '');
  if (!orderId) throw new HttpsError('invalid-argument', 'An order reference is required.');
  const orderRef = db.doc(`orders/${orderId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(orderRef);
    if (!snapshot.exists) throw new HttpsError('not-found', 'Order not found.');
    if (snapshot.get('status') !== 'pending') throw new HttpsError('failed-precondition', 'Only pending orders can be cancelled.');
    transaction.update(orderRef, { status: 'cancelled', paymentStatus: 'cancelled', cancelledAt: FieldValue.serverTimestamp(), cancelledBy: actor.uid });
  });
  return { orderId, status: 'cancelled' };
});

exports.confirmOrderPayment = onCall(async (request) => {
  await requireRole(request, ['manager']);
  const db = databaseFor(request);
  const orderId = String(request.data?.orderId || '');
  if (!orderId) throw new HttpsError('invalid-argument', 'An order reference is required.');
  const orderRef = db.doc(`orders/${orderId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(orderRef);
    if (!snapshot.exists) throw new HttpsError('not-found', 'Order not found.');
    if (snapshot.get('status') !== 'pending' || snapshot.get('paymentStatus') !== 'awaiting_confirmation') {
      throw new HttpsError('failed-precondition', 'This order is not awaiting payment confirmation.');
    }
    transaction.update(orderRef, { paymentStatus: 'confirmed', paymentConfirmedAt: FieldValue.serverTimestamp(), paymentConfirmedBy: request.auth.uid });
  });
  return { orderId, paymentStatus: 'confirmed' };
});

exports.returnSaleItems = onCall(async (request) => {
  const actor = await requireRole(request, ['manager']);
  const db = databaseFor(request);
  const saleId = String(request.data?.saleId || '');
  const reason = String(request.data?.reason || '').trim();
  const requestedItems = Array.isArray(request.data?.items) ? request.data.items : [];
  if (!saleId || !reason || requestedItems.length === 0) {
    throw new HttpsError('invalid-argument', 'Choose at least one item quantity and enter a return reason.');
  }

  const saleRef = db.doc(`sales/${saleId}`);
  const returnRef = db.collection('saleReturns').doc();
  await db.runTransaction(async (transaction) => {
    const saleSnapshot = await transaction.get(saleRef);
    if (!saleSnapshot.exists) throw new HttpsError('not-found', 'Sale not found.');
    const sale = saleSnapshot.data();
    if (!['completed', 'partially_returned'].includes(sale.status)) {
      throw new HttpsError('failed-precondition', 'This sale has no remaining quantities to return.');
    }

    const originalItems = Array.isArray(sale.items) ? sale.items : [];
    if (originalItems.some((item) => !item.variantId)) {
      throw new HttpsError('failed-precondition', 'A returned product is missing variation-level inventory and cannot be safely restocked.');
    }
    const alreadyReturned = Array.isArray(sale.returnedItems) ? sale.returnedItems : [];
    const returnLines = requestedItems.map((requestLine) => {
      const originalIndex = Number(requestLine.originalIndex);
      const original = originalItems[originalIndex];
      const quantity = quantityOf(requestLine.quantity);
      if (!original || quantity < 1) throw new HttpsError('invalid-argument', 'A return line is invalid.');
      const returnedBefore = alreadyReturned.filter((line) => Number(line.originalIndex) === originalIndex).reduce((sum, line) => sum + quantityOf(line.quantity), 0);
      if (returnedBefore + quantity > quantityOf(original.quantity)) {
        throw new HttpsError('failed-precondition', `${original.name}: return quantity exceeds the unreturned quantity.`);
      }
      return { originalIndex, quantity, item: original };
    });

    const productRefs = [...new Set(returnLines.map(({ item }) => item.productId))].map((id) => db.doc(`products/${id}`));
    const productSnapshots = new Map();
    for (const ref of productRefs) {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw new HttpsError('not-found', 'A product in this return no longer exists.');
      productSnapshots.set(ref.id, snapshot.data());
    }
    const orderRef = sale.orderId ? db.doc(`orders/${sale.orderId}`) : null;
    const orderSnapshot = orderRef ? await transaction.get(orderRef) : null;

    const updated = new Map();
    let returnSubtotal = 0;
    let returnCost = 0;
    for (const line of returnLines) {
      const item = line.item;
      const product = updated.get(item.productId) || productSnapshots.get(item.productId);
      const returnedLine = { ...item, quantity: line.quantity };
      returnSubtotal += Number(item.price || 0) * line.quantity;
      returnCost += (item.unitCost == null ? unitCostOf(product, item) : Number(item.unitCost)) * line.quantity;
      updated.set(item.productId, { ...product, ...changeStock(product, returnedLine, 1) });
    }

    const originalSubtotal = Number(sale.subtotal ?? ((sale.items || []).reduce((sum, item) => sum + Number(item.price || 0) * quantityOf(item.quantity), 0)));
    const adjustmentFactor = originalSubtotal > 0 ? Number(sale.total || 0) / originalSubtotal : 1;
    const returnTotal = Number((returnSubtotal * adjustmentFactor).toFixed(2));

    for (const [productId, product] of updated) {
      transaction.update(db.doc(`products/${productId}`), {
        ...(product.variants ? { variants: product.variants } : {}),
        stock: product.stock,
        isAvailable: product.isAvailable,
      });
    }

    const nextReturnedItems = [...alreadyReturned, ...returnLines.map(({ originalIndex, quantity, item }) => ({ originalIndex, quantity, productId: item.productId, variantId: item.variantId || null }))];
    const fullyReturned = originalItems.every((item, originalIndex) => nextReturnedItems.filter((line) => line.originalIndex === originalIndex).reduce((sum, line) => sum + quantityOf(line.quantity), 0) >= quantityOf(item.quantity));
    const netTotal = Math.max(0, Number(sale.total || 0) - returnTotal);
    const netCost = netTotal <= 0 ? 0 : Math.max(0, Number(sale.costTotal || 0) - returnCost);
    const now = FieldValue.serverTimestamp();
    transaction.update(saleRef, {
      returnedItems: nextReturnedItems,
      returnedTotal: Number((Number(sale.returnedTotal || 0) + returnTotal).toFixed(2)),
      total: Number(netTotal.toFixed(2)),
      costTotal: Number(netCost.toFixed(2)),
      ...costSummary(netTotal, netCost),
      status: fullyReturned ? 'returned' : 'partially_returned',
      lastReturnedAt: now,
      lastReturnedBy: actor.uid,
      lastReturnedByName: actorName(request, actor),
    });
    transaction.create(returnRef, {
      saleId,
      items: returnLines.map(({ originalIndex, quantity, item }) => ({ originalIndex, ...item, quantity })),
      total: Number(returnTotal.toFixed(2)),
      costTotal: Number(returnCost.toFixed(2)),
      reason,
      returnedBy: actor.uid,
      returnedByName: actorName(request, actor),
      createdAt: now,
    });

    if (orderRef && orderSnapshot?.exists) {
      transaction.update(orderRef, {
        status: fullyReturned ? 'returned' : 'partially_returned',
        paymentStatus: fullyReturned ? 'return_recorded' : 'partial_return_recorded',
        total: Number(Math.max(0, Number(orderSnapshot.get('total') || 0) - returnTotal).toFixed(2)),
        returnedTotal: Number((Number(orderSnapshot.get('returnedTotal') || 0) + returnTotal).toFixed(2)),
        updatedAt: now,
      });
    }
  });
  return { saleId, returnId: returnRef.id };
});

exports.shareProductImage = onRequest(async (request, response) => {
  const db = databaseFor(request);
  const origin = request.get('origin');
  if (origin && PRODUCT_IMAGE_ORIGINS.has(origin)) {
    response.set('Access-Control-Allow-Origin', origin);
    response.set('Vary', 'Origin');
    response.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    response.set('Access-Control-Allow-Headers', 'Authorization');
  }
  if (request.method === 'OPTIONS') {
    response.status(204).end();
    return;
  }
  if (request.method !== 'GET') {
    response.status(405).send('Use GET to load a product photo.');
    return;
  }

  try {
    const authorization = request.get('authorization') || '';
    const token = authorization.match(/^Bearer (.+)$/i)?.[1];
    if (!token) {
      response.status(401).send('Sign in before sharing product photos.');
      return;
    }
    const decoded = await getAuth().verifyIdToken(token);
    const role = await resolveRole(db, decoded.uid, decoded);
    if (role !== 'manager') {
      response.status(403).send('Only store managers can share product photos.');
      return;
    }

    const productId = String(request.query.productId || '');
    const variantId = String(request.query.variantId || '');
    if (!productId || productId.length > 150) {
      response.status(400).send('A valid product is required.');
      return;
    }
    const productSnapshot = await db.doc(`products/${productId}`).get();
    if (!productSnapshot.exists) {
      response.status(404).send('This product no longer exists.');
      return;
    }
    const product = productSnapshot.data();
    if (product.status === 'inactive') {
      response.status(409).send('This product is inactive.');
      return;
    }

    const requestedImageUrl = String(request.query.imageUrl || '');
    let imageUrl = '';
    if (variantId) {
      const variant = (Array.isArray(product.variants) ? product.variants : []).find((entry) => entry.id === variantId);
      if (!variant || Number(variant.stock) <= 0) {
        response.status(409).send('This variation is no longer in stock. Refresh inventory and try again.');
        return;
      }
      const allowedImages = [variant.imageUrl, product.imageUrl, ...(Array.isArray(product.images) ? product.images : [])].filter(Boolean);
      if (!allowedImages.includes(requestedImageUrl)) {
        response.status(403).send('That photo does not belong to the selected variation.');
        return;
      }
      imageUrl = requestedImageUrl;
    } else if (!(Array.isArray(product.variants) && product.variants.length) && Number(product.stock) > 0) {
      const allowedImages = [product.imageUrl, ...(Array.isArray(product.images) ? product.images : [])].filter(Boolean);
      if (!allowedImages.includes(requestedImageUrl)) {
        response.status(403).send('That photo does not belong to this product.');
        return;
      }
      imageUrl = requestedImageUrl;
    } else {
      response.status(409).send('This item has no available stock.');
      return;
    }

    const parsedUrl = new URL(imageUrl);
    const encodedPath = parsedUrl.pathname.match(/^\/v0\/b\/[^/]+\/o\/(.+)$/)?.[1];
    const objectPath = encodedPath ? decodeURIComponent(encodedPath) : '';
    const ALLOWED_PREFIXES = ['products/', 'demo/products/', 'live/products/'];
    if (parsedUrl.hostname !== 'firebasestorage.googleapis.com' || !ALLOWED_PREFIXES.some((prefix) => objectPath.startsWith(prefix))) {
      response.status(400).send('The product photo is not stored in the product image bucket.');
      return;
    }
    const imageFile = getStorage().bucket().file(objectPath);
    const [[bytes], [metadata]] = await Promise.all([imageFile.download(), imageFile.getMetadata()]);
    response.set('Content-Type', metadata.contentType || 'application/octet-stream');
    response.set('Cache-Control', 'private, no-store');
    response.status(200).send(bytes);
  } catch (error) {
    console.error('Could not prepare product image for WhatsApp share:', error);
    response.status(500).send('Could not prepare this product photo. Please try again.');
  }
});

// NOTE: The Firestore -> Google Sheet backup triggers (backup.js) are currently
// not deployed because they require the SHEETS_WEBHOOK_URL/SHEETS_WEBHOOK_SECRET
// secrets in Secret Manager. Wire them back by uncommenting the line below once
// the secrets are set: `Object.assign(exports, require('./backup'));`
