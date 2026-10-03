const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');

initializeApp();
const db = getFirestore();
const OWNER_EMAIL = 'opefayemi1@gmail.com';
const STAFF_ROLES = new Set(['manager', 'attendant']);

async function resolveRole(uid, token = {}) {
  if (token.email === OWNER_EMAIL) return 'manager';
  if (token.manager === true) return 'manager';
  if (token.attendant === true) return 'attendant';
  const staff = await db.doc(`staff/${uid}`).get();
  if (staff.exists && STAFF_ROLES.has(staff.get('role'))) return staff.get('role');
  return 'customer';
}

async function requireRole(request, roles) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  const role = await resolveRole(request.auth.uid, request.auth.token);
  if (!roles.includes(role)) throw new HttpsError('permission-denied', 'Your staff role cannot perform this action.');
  return { uid: request.auth.uid, role };
}

// Walk-in sales are open to managers and to attendants a manager has
// explicitly granted sales access to via the staff console.
async function requireSalesAccess(request) {
  const actor = await requireRole(request, ['manager', 'attendant']);
  if (actor.role === 'manager') return actor;
  if (request.auth.token.canSell === true) return actor;
  const staff = await db.doc(`staff/${request.auth.uid}`).get();
  if (staff.exists && staff.get('canSell') === true) return actor;
  throw new HttpsError('permission-denied', 'You have not been given permission to record sales.');
}

function unitCostOf(product, item) {
  if (item.variantId) {
    const variant = (product.variants || []).find((entry) => entry.id === item.variantId);
    const variantCost = Number(variant?.costPrice);
    if (Number.isFinite(variantCost)) return variantCost;
  }
  const productCost = Number(product.costPrice);
  return Number.isFinite(productCost) ? productCost : 0;
}

function costSummary(total, costTotal) {
  const margin = total - costTotal;
  return {
    costTotal: Number(costTotal.toFixed(2)),
    margin: Number(margin.toFixed(2)),
    marginPercent: total > 0 ? Number(((margin / total) * 100).toFixed(2)) : null,
  };
}

async function resolvePaymentTender(paymentMethod, paymentAccountId) {
  if (paymentMethod === 'cash') return { paymentMethod, paymentAccountId: null, paymentAccountName: 'Cash' };

  const settings = await db.doc('storeSettings/payment').get();
  const settingsData = settings.exists() ? settings.data() : {};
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
// keep refreshing the orders screen to notice new sales.
exports.notifyNewOrder = onDocumentCreated('orders/{orderId}', async (event) => {
  const order = event.data?.data();
  if (!order) return;
  const itemCount = (order.items || []).reduce((sum, item) => sum + quantityOf(item.quantity), 0);
  const who = order.customerName || order.email || 'A customer';

  await db.collection('notifications').add({
    type: 'new_order',
    title: 'New order received',
    body: `${who} · ${itemCount} ${itemCount === 1 ? 'item' : 'items'} · ${money(order.total)}`,
    orderId: event.params.orderId,
    createdAt: FieldValue.serverTimestamp(),
  });
});

exports.recordSale = onCall(async (request) => {
  const actor = await requireSalesAccess(request);
  const items = Array.isArray(request.data?.items) ? request.data.items : [];
  if (items.length === 0) throw new HttpsError('invalid-argument', 'Add at least one item to the sale.');

  const tender = await resolvePaymentTender(
    request.data?.paymentMethod === 'cash' ? 'cash' : 'bank_transfer',
    request.data?.paymentAccountId,
  );
  const customerName = String(request.data?.customerName || '').trim();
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
    let total = 0;
    let costTotal = 0;
    for (const item of items) {
      const product = updated.get(item.productId) || snapshots.get(item.productId);
      if (!product) throw new HttpsError('not-found', 'A product in this sale could not be loaded.');
      const quantity = quantityOf(item.quantity);
      total += getUnitPrice(product, item) * quantity;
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

    const now = FieldValue.serverTimestamp();
    transaction.create(saleRef, {
      userId: null,
      customerName,
      items,
      total: Number(total.toFixed(2)),
      ...costSummary(total, costTotal),
      ...tender,
      paymentStatus: 'confirmed',
      status: 'completed',
      source: 'manual',
      createdAt: now,
      completedAt: now,
      completedBy: actor.uid,
    });
  });

  return { saleId: saleRef.id };
});

exports.setStaffRole = onCall(async (request) => {
  await requireRole(request, ['manager']);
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
  await db.doc(`staff/${targetUser.uid}`).set({ uid: targetUser.uid, email, role, canSell, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { uid: targetUser.uid, email, role, canSell };
});

exports.completeOrder = onCall(async (request) => {
  const actor = await requireRole(request, ['manager', 'attendant']);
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
      items,
      total,
      ...costSummary(total, costTotal),
      paymentMethod: order.paymentMethod || 'bank_transfer',
      paymentAccountId: order.paymentAccountId || null,
      paymentAccountName: order.paymentMethod === 'cash' ? 'Cash' : (order.paymentAccountName || null),
      paymentStatus: 'confirmed',
      status: 'completed',
      source: 'online_order',
      createdAt: now,
      completedAt: now,
      completedBy: actor.uid,
    });
    transaction.update(orderRef, {
      status: 'processing',
      fulfillmentStatus: 'packing',
      paymentStatus: 'confirmed',
      saleId: saleRef.id,
      completedAt: now,
      completedBy: actor.uid,
      updatedAt: now,
    });
  });
  return { saleId: saleRef.id };
});

exports.updateOrderFulfillment = onCall(async (request) => {
  const actor = await requireRole(request, ['manager', 'attendant']);
  const orderId = String(request.data?.orderId || '');
  const status = request.data?.status;
  if (!orderId || !['packing', 'dispatched', 'delivered'].includes(status)) {
    throw new HttpsError('invalid-argument', 'Provide an order and a valid fulfillment status.');
  }
  const orderRef = db.doc(`orders/${orderId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(orderRef);
    if (!snapshot.exists) throw new HttpsError('not-found', 'Order not found.');
    if (snapshot.get('status') !== 'processing') throw new HttpsError('failed-precondition', 'Only approved orders can be packed or dispatched.');
    const current = snapshot.get('fulfillmentStatus') || 'packing';
    const transitions = { packing: ['dispatched'], dispatched: ['delivered'], delivered: [] };
    if (!transitions[current]?.includes(status)) throw new HttpsError('failed-precondition', `Cannot move an order from ${current} to ${status}.`);
    transaction.update(orderRef, { fulfillmentStatus: status, updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.uid });
  });
  return { orderId, status };
});

exports.cancelPendingOrder = onCall(async (request) => {
  const actor = await requireRole(request, ['manager', 'attendant']);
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
