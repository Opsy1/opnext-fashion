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

const DEFAULT_LOCATION_ID = 'main';
const DEFAULT_LOCATION_NAME = 'Main Store';

function stockMapOf(value) {
  const result = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [variantId, quantity] of Object.entries(value)) {
    result[variantId] = quantityOf(quantity);
  }
  return result;
}

function inventoryKey(locationId, productId) {
  return `${locationId}::${productId}`;
}

async function commitWrites(db, writes) {
  for (let index = 0; index < writes.length; index += 400) {
    const batch = db.batch();
    for (const write of writes.slice(index, index + 400)) {
      batch.set(write.ref, write.data, write.options || {});
    }
    await batch.commit();
  }
}

async function loadProductSnapshots(transaction, db, productIds) {
  const products = new Map();
  for (const productId of [...new Set(productIds)]) {
    const snapshot = await transaction.get(db.doc(`products/${productId}`));
    if (!snapshot.exists) throw new HttpsError('not-found', 'A product in this operation no longer exists.');
    products.set(productId, snapshot.data());
  }
  return products;
}

async function loadLocations(transaction, db, locationIds, requireActive = true) {
  const locations = new Map();
  for (const locationId of [...new Set(locationIds)]) {
    if (!locationId) throw new HttpsError('failed-precondition', 'Choose a location for this stock movement.');
    const snapshot = await transaction.get(db.doc(`locations/${locationId}`));
    if (!snapshot.exists) throw new HttpsError('not-found', 'The selected location no longer exists.');
    const location = { ...snapshot.data(), id: snapshot.id };
    if (requireActive && location.status === 'inactive') {
      throw new HttpsError('failed-precondition', `${location.name || location.id} is inactive and cannot be used for new stock movements.`);
    }
    locations.set(locationId, location);
  }
  return locations;
}

async function loadInventorySnapshots(transaction, db, pairs) {
  const inventories = new Map();
  const seen = new Set();
  for (const pair of pairs) {
    const key = inventoryKey(pair.locationId, pair.productId);
    if (seen.has(key)) continue;
    seen.add(key);
    const snapshot = await transaction.get(db.doc(`locations/${pair.locationId}/inventory/${pair.productId}`));
    inventories.set(key, snapshot.exists
      ? { ...snapshot.data(), locationId: pair.locationId, productId: pair.productId }
      : { locationId: pair.locationId, productId: pair.productId, variants: {}, legacyStock: 0 });
  }
  return inventories;
}

function applyAggregateDelta(product, variantId, delta, itemName, variantLabel) {
  const hasVariants = Array.isArray(product.variants) && product.variants.length > 0;
  if (!hasVariants) {
    const nextStock = quantityOf(product.stock) + delta;
    if (nextStock < 0) {
      throw new HttpsError('failed-precondition', `${itemName || 'Item'} has insufficient aggregate stock.`);
    }
    return { stock: nextStock, isAvailable: nextStock > 0 };
  }
  const variants = [...product.variants];
  const index = variants.findIndex((entry) => entry.id === variantId);
  if (index < 0) {
    throw new HttpsError('failed-precondition', `${itemName || 'Item'}: configure variation-level inventory before moving this stock.`);
  }
  const nextStock = quantityOf(variants[index].stock) + delta;
  if (nextStock < 0) {
    throw new HttpsError('failed-precondition', `${itemName || 'Item'} (${variantLabel || variants[index].label || 'variant'}) has insufficient aggregate stock.`);
  }
  variants[index] = { ...variants[index], stock: nextStock };
  const stock = variants.reduce((sum, entry) => sum + quantityOf(entry.stock), 0);
  return { variants, stock, isAvailable: stock > 0 };
}

function applyInventoryDeltas(productSnapshots, inventorySnapshots, deltas) {
  const products = new Map();
  const inventories = new Map();
  for (const delta of deltas) {
    const quantity = quantityOf(delta.quantity);
    if (quantity < 1) throw new HttpsError('invalid-argument', 'Stock quantities must be at least one.');
    const step = delta.direction < 0 ? -quantity : quantity;
    const product = products.get(delta.productId) || productSnapshots.get(delta.productId);
    if (!product) throw new HttpsError('not-found', 'A product in this operation could not be loaded.');
    if (step < 0 && product.status === 'inactive') {
      throw new HttpsError('failed-precondition', `${delta.name || 'Item'} is inactive and cannot be sold or transferred.`);
    }

    const aggregate = applyAggregateDelta(product, delta.variantId, step, delta.name, delta.variantLabel);
    products.set(delta.productId, { ...product, ...aggregate });

    const hasVariants = Array.isArray(product.variants) && product.variants.length > 0;
    const key = inventoryKey(delta.locationId, delta.productId);
    const inventory = inventories.get(key) || inventorySnapshots.get(key)
      || { locationId: delta.locationId, productId: delta.productId, variants: {}, legacyStock: 0 };
    const variants = stockMapOf(inventory.variants);
    let legacyStock = quantityOf(inventory.legacyStock);
    if (hasVariants) {
      const nextLocationStock = quantityOf(variants[delta.variantId]) + step;
      if (nextLocationStock < 0) {
        throw new HttpsError('failed-precondition', `${delta.name || 'Item'} (${delta.variantLabel || 'variant'}) has insufficient stock at ${delta.locationName || delta.locationId}.`);
      }
      variants[delta.variantId] = nextLocationStock;
    } else {
      const nextLocationStock = legacyStock + step;
      if (nextLocationStock < 0) {
        throw new HttpsError('failed-precondition', `${delta.name || 'Item'} has insufficient stock at ${delta.locationName || delta.locationId}.`);
      }
      legacyStock = nextLocationStock;
    }
    inventories.set(key, { ...inventory, locationId: delta.locationId, productId: delta.productId, variants, legacyStock });
  }
  return { products, inventories };
}

function writeInventoryUpdates(transaction, db, products, inventories, actor, now) {
  for (const [productId, product] of products) {
    transaction.update(db.doc(`products/${productId}`), {
      ...(Array.isArray(product.variants) ? { variants: product.variants } : {}),
      stock: quantityOf(product.stock),
      isAvailable: quantityOf(product.stock) > 0,
    });
  }
  for (const inventory of inventories.values()) {
    transaction.set(db.doc(`locations/${inventory.locationId}/inventory/${inventory.productId}`), {
      ...inventory,
      locationId: inventory.locationId,
      productId: inventory.productId,
      variants: stockMapOf(inventory.variants),
      legacyStock: quantityOf(inventory.legacyStock),
      updatedAt: now,
      updatedBy: actor?.uid || null,
      updatedByName: actor?.name || null,
    }, { merge: true });
  }
}

async function staffPermissions(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  const db = databaseFor(request);
  const uid = request.auth.uid;
  const role = await resolveRole(db, uid, request.auth.token || {});
  const staffSnapshot = await db.doc(`staff/${uid}`).get();
  const staff = staffSnapshot.exists ? staffSnapshot.data() : {};
  const manager = role === 'manager';
  return {
    uid,
    role,
    name: actorName(request, { uid }),
    canSell: manager || request.auth.token.canSell === true || staff.canSell === true,
    canApproveOrders: manager || request.auth.token.canApproveOrders === true || staff.canApproveOrders === true,
    canSplitOrders: manager || request.auth.token.canSplitOrders === true || staff.canSplitOrders === true,
  };
}

async function requireApprovalAccess(request) {
  const actor = await staffPermissions(request);
  if (!actor.canApproveOrders) {
    throw new HttpsError('permission-denied', 'You do not have permission to approve orders.');
  }
  return actor;
}

function assertRequestedAllocations(requested, items, actor) {
  if (!Array.isArray(requested)) return null;
  const allocations = new Map();
  let usesSplit = false;
  for (const entry of requested) {
    const itemIndex = Number(entry?.itemIndex);
    if (!Number.isInteger(itemIndex) || itemIndex < 0 || itemIndex >= items.length) {
      throw new HttpsError('invalid-argument', 'An allocation line points to an item that is not on this order.');
    }
    const lines = Array.isArray(entry?.lines) ? entry.lines : [];
    if (!lines.length) throw new HttpsError('invalid-argument', 'Every allocated item needs at least one location.');
    const seen = new Set();
    let total = 0;
    const normalized = [];
    for (const line of lines) {
      const locationId = String(line?.locationId || '').trim();
      const quantity = quantityOf(line?.quantity);
      if (!locationId || quantity < 1) throw new HttpsError('invalid-argument', 'Allocation quantities must be positive and name a location.');
      if (seen.has(locationId)) throw new HttpsError('invalid-argument', 'The same location cannot be listed twice for one item.');
      seen.add(locationId);
      total += quantity;
      normalized.push({ locationId, quantity });
    }
    if (total !== quantityOf(items[itemIndex].quantity)) {
      throw new HttpsError('invalid-argument', `${items[itemIndex].name || 'Item'}: allocated quantities must equal the ordered quantity.`);
    }
    allocations.set(itemIndex, normalized);
    if (normalized.length > 1) usesSplit = true;
  }
  if (allocations.size !== items.length) {
    throw new HttpsError('invalid-argument', 'Allocate every item on this order.');
  }
  if (usesSplit && !actor.canSplitOrders) {
    throw new HttpsError('permission-denied', 'You need split permission to approve an order across multiple locations.');
  }
  return allocations;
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
  const locationId = String(request.data?.locationId || '').trim();
  const saleRef = db.collection('sales').doc();

  await db.runTransaction(async (transaction) => {
    const locations = await loadLocations(transaction, db, [locationId]);
    const location = locations.get(locationId);
    const snapshots = await loadProductSnapshots(transaction, db, items.map((item) => item.productId));
    const deltas = items.map((item) => ({
      productId: item.productId,
      variantId: item.variantId,
      locationId,
      locationName: location?.name || locationId,
      quantity: item.quantity,
      direction: -1,
      name: item.name,
      variantLabel: item.variantLabel,
    }));
    const inventorySnapshots = await loadInventorySnapshots(transaction, db, deltas);
    const { products, inventories } = applyInventoryDeltas(snapshots, inventorySnapshots, deltas);

    let subtotal = 0;
    let costTotal = 0;
    const itemsWithAllocations = items.map((item) => {
      const product = snapshots.get(item.productId);
      const quantity = quantityOf(item.quantity);
      subtotal += getUnitPrice(product, item) * quantity;
      costTotal += unitCostOf(product, item) * quantity;
      return {
        ...item,
        locationId,
        locationName: location?.name || locationId,
        allocations: [{ locationId, locationName: location?.name || locationId, quantity }],
      };
    });

    const boundedAdjustment = adjustmentType === 'discount' ? Math.min(subtotal, adjustmentAmount) : adjustmentType === 'surcharge' ? adjustmentAmount : 0;
    const discountTotal = adjustmentType === 'discount' ? boundedAdjustment : 0;
    const surchargeTotal = adjustmentType === 'surcharge' ? boundedAdjustment : 0;
    const total = Math.max(0, subtotal - discountTotal + surchargeTotal);
    const now = FieldValue.serverTimestamp();
    writeInventoryUpdates(transaction, db, products, inventories, { uid: actor.uid, name: actorName(request, actor) }, now);
    transaction.create(saleRef, {
      userId: null,
      customerName,
      items: recordItemCosts(itemsWithAllocations, snapshots),
      locationId,
      locationName: location?.name || locationId,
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
  const canApproveOrders = request.data?.canApproveOrders === true && role !== 'customer';
  const canSplitOrders = request.data?.canSplitOrders === true && role !== 'customer';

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
  delete claims.canApproveOrders;
  delete claims.canSplitOrders;
  if (role === 'manager') claims.manager = true;
  if (role === 'attendant') claims.attendant = true;
  if (canSell) claims.canSell = true;
  if (canApproveOrders) claims.canApproveOrders = true;
  if (canSplitOrders) claims.canSplitOrders = true;
  await getAuth().setCustomUserClaims(targetUser.uid, claims);
  await db.doc(`staff/${targetUser.uid}`).set({
    uid: targetUser.uid,
    email,
    displayName: targetUser.displayName || '',
    role,
    canSell,
    canApproveOrders,
    canSplitOrders,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { uid: targetUser.uid, email, role, canSell, canApproveOrders, canSplitOrders };
});

exports.completeOrder = onCall(async (request) => {
  const actor = await requireApprovalAccess(request);
  const db = databaseFor(request);
  const orderId = String(request.data?.orderId || '');
  if (!orderId) throw new HttpsError('invalid-argument', 'An order reference is required.');

  const orderRef = db.doc(`orders/${orderId}`);
  const saleRef = db.collection('sales').doc();
  let allocationPreview = null;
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
    const items = Array.isArray(order.items) ? order.items : [];
    if (!items.length) throw new HttpsError('failed-precondition', 'This order has no items.');
    const requestedAllocations = assertRequestedAllocations(request.data?.allocations, items, actor);
    const requestedLocationIds = requestedAllocations
      ? [...new Set([...requestedAllocations.values()].flat().map((line) => line.locationId))]
      : [];
    const explicitLocations = requestedAllocations
      ? await loadLocations(transaction, db, requestedLocationIds)
      : new Map();
    let activeLocations = [];
    if (!requestedAllocations) {
      const activeSnapshot = await transaction.get(db.collection('locations').where('status', '==', 'active'));
      activeLocations = activeSnapshot.docs
        .map((snapshot) => ({ ...snapshot.data(), id: snapshot.id }))
        .sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault))
          || Number(a.sortOrder || 0) - Number(b.sortOrder || 0)
          || String(a.name || '').localeCompare(String(b.name || '')));
      if (!activeLocations.length) {
        throw new HttpsError('failed-precondition', 'Create an active store location before approving orders.');
      }
    }

    const snapshots = await loadProductSnapshots(transaction, db, items.map((item) => item.productId));
    const inventoryPairs = [];
    if (requestedAllocations) {
      for (const [itemIndex, lines] of requestedAllocations) {
        for (const line of lines) {
          inventoryPairs.push({ locationId: line.locationId, productId: items[itemIndex].productId });
        }
      }
    } else {
      for (const location of activeLocations) {
        for (const item of items) inventoryPairs.push({ locationId: location.id, productId: item.productId });
      }
    }
    const inventorySnapshots = await loadInventorySnapshots(transaction, db, inventoryPairs);

    const allocations = new Map();
    const deltas = [];
    for (const [itemIndex, item] of items.entries()) {
      const quantity = quantityOf(item.quantity);
      let itemAllocations;
      if (requestedAllocations) {
        itemAllocations = requestedAllocations.get(itemIndex).map((line) => ({
          ...line,
          locationName: explicitLocations.get(line.locationId)?.name || line.locationId,
        }));
      } else {
        const product = snapshots.get(item.productId);
        const hasVariants = Array.isArray(product?.variants) && product.variants.length > 0;
        const selected = activeLocations.find((location) => {
          const inventory = inventorySnapshots.get(inventoryKey(location.id, item.productId));
          const available = hasVariants
            ? quantityOf(inventory?.variants?.[item.variantId])
            : quantityOf(inventory?.legacyStock);
          return available >= quantity;
        });
        if (!selected) {
          throw new HttpsError('failed-precondition', `${item.name || 'Item'}: no single location has enough stock. Split this order by location to approve it.`);
        }
        itemAllocations = [{ locationId: selected.id, locationName: selected.name || selected.id, quantity }];
      }
      allocations.set(itemIndex, itemAllocations);
      for (const line of itemAllocations) {
        deltas.push({
          productId: item.productId,
          variantId: item.variantId,
          locationId: line.locationId,
          locationName: line.locationName,
          quantity: line.quantity,
          direction: -1,
          name: item.name,
          variantLabel: item.variantLabel,
        });
      }
    }

    let total = 0;
    let costTotal = 0;
    const itemsWithAllocations = items.map((item, index) => {
      const product = snapshots.get(item.productId);
      total += getUnitPrice(product, item) * quantityOf(item.quantity);
      costTotal += unitCostOf(product, item) * quantityOf(item.quantity);
      const itemAllocation = allocations.get(index);
      return {
        ...item,
        locationId: itemAllocation[0].locationId,
        locationName: itemAllocation[0].locationName,
        allocations: itemAllocation,
      };
    });
    if (Math.abs(total - Number(order.total)) > 0.01) {
      throw new HttpsError('failed-precondition', 'The order total no longer matches the current price.');
    }

    const { products, inventories } = applyInventoryDeltas(snapshots, inventorySnapshots, deltas);
    const primaryAllocation = allocations.get(0)[0];
    const now = FieldValue.serverTimestamp();
    writeInventoryUpdates(transaction, db, products, inventories, { uid: actor.uid, name: actorName(request, actor) }, now);
    transaction.create(saleRef, {
      orderId,
      userId: order.userId || null,
      customerName: order.customerName || order.email || '',
      items: recordItemCosts(itemsWithAllocations, snapshots),
      locationId: primaryAllocation.locationId,
      locationName: primaryAllocation.locationName,
      allocations: [...allocations.values()],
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
      locationId: primaryAllocation.locationId,
      locationName: primaryAllocation.locationName,
      allocations: [...allocations.values()],
      completedAt: now,
      completedBy: actor.uid,
      completedByName: actorName(request, actor),
      updatedBy: actor.uid,
      updatedByName: actorName(request, actor),
      updatedAt: now,
    });
    allocationPreview = [...allocations.values()];
  });
  return { saleId: saleRef.id, allocations: allocationPreview };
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
  await requireApprovalAccess(request);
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

    const previouslyReturnedByLocation = new Map();
    for (const line of alreadyReturned) {
      const locations = Array.isArray(line.allocations) && line.allocations.length
        ? line.allocations
        : [{ locationId: line.locationId || sale.locationId || DEFAULT_LOCATION_ID, quantity: line.quantity }];
      for (const allocation of locations) {
        const key = `${Number(line.originalIndex)}::${allocation.locationId}`;
        previouslyReturnedByLocation.set(key, (previouslyReturnedByLocation.get(key) || 0) + quantityOf(allocation.quantity));
      }
    }
    const returnAllocations = new Map();
    const locationIds = [];
    for (const line of returnLines) {
      const originalAllocations = Array.isArray(line.item.allocations) && line.item.allocations.length
        ? line.item.allocations.map((allocation) => ({
          locationId: allocation.locationId,
          locationName: allocation.locationName || allocation.locationId,
          quantity: quantityOf(allocation.quantity),
        }))
        : [{ locationId: line.item.locationId || sale.locationId || DEFAULT_LOCATION_ID, locationName: line.item.locationName || sale.locationName || '', quantity: quantityOf(line.item.quantity) }];
      let remaining = line.quantity;
      const allocations = [];
      for (const allocation of originalAllocations) {
        if (remaining < 1) break;
        const key = `${line.originalIndex}::${allocation.locationId}`;
        const available = Math.max(0, allocation.quantity - (previouslyReturnedByLocation.get(key) || 0));
        const quantity = Math.min(remaining, available);
        if (quantity > 0) {
          allocations.push({ locationId: allocation.locationId, locationName: allocation.locationName, quantity });
          locationIds.push(allocation.locationId);
          remaining -= quantity;
        }
      }
      if (remaining > 0) {
        throw new HttpsError('failed-precondition', `${line.item.name || 'Item'}: the original location stock cannot accept this return.`);
      }
      returnAllocations.set(line.originalIndex, allocations);
    }

    const productSnapshots = await loadProductSnapshots(transaction, db, returnLines.map(({ item }) => item.productId));
    const locations = await loadLocations(transaction, db, locationIds, false);
    const orderRef = sale.orderId ? db.doc(`orders/${sale.orderId}`) : null;
    const orderSnapshot = orderRef ? await transaction.get(orderRef) : null;

    const deltas = [];
    let returnSubtotal = 0;
    let returnCost = 0;
    for (const line of returnLines) {
      const item = line.item;
      const product = productSnapshots.get(item.productId);
      returnSubtotal += Number(item.price || 0) * line.quantity;
      returnCost += (item.unitCost == null ? unitCostOf(product, item) : Number(item.unitCost)) * line.quantity;
      for (const allocation of returnAllocations.get(line.originalIndex)) {
        deltas.push({
          productId: item.productId,
          variantId: item.variantId,
          locationId: allocation.locationId,
          locationName: locations.get(allocation.locationId)?.name || allocation.locationName || allocation.locationId,
          quantity: allocation.quantity,
          direction: 1,
          name: item.name,
          variantLabel: item.variantLabel,
        });
      }
    }

    const inventorySnapshots = await loadInventorySnapshots(transaction, db, deltas);
    const { products, inventories } = applyInventoryDeltas(productSnapshots, inventorySnapshots, deltas);
    const originalSubtotal = Number(sale.subtotal ?? ((sale.items || []).reduce((sum, item) => sum + Number(item.price || 0) * quantityOf(item.quantity), 0)));
    const adjustmentFactor = originalSubtotal > 0 ? Number(sale.total || 0) / originalSubtotal : 1;
    const returnTotal = Number((returnSubtotal * adjustmentFactor).toFixed(2));
    const now = FieldValue.serverTimestamp();

    writeInventoryUpdates(transaction, db, products, inventories, { uid: actor.uid, name: actorName(request, actor) }, now);

    const nextReturnedItems = [...alreadyReturned, ...returnLines.map(({ originalIndex, quantity, item }) => ({
      originalIndex,
      quantity,
      productId: item.productId,
      variantId: item.variantId || null,
      allocations: returnAllocations.get(originalIndex),
    }))];
    const fullyReturned = originalItems.every((item, originalIndex) => nextReturnedItems.filter((line) => line.originalIndex === originalIndex).reduce((sum, line) => sum + quantityOf(line.quantity), 0) >= quantityOf(item.quantity));
    const netTotal = Math.max(0, Number(sale.total || 0) - returnTotal);
    const netCost = netTotal <= 0 ? 0 : Math.max(0, Number(sale.costTotal || 0) - returnCost);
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
      items: returnLines.map(({ originalIndex, quantity, item }) => ({
        originalIndex,
        ...item,
        quantity,
        allocations: returnAllocations.get(originalIndex),
      })),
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

exports.transferStock = onCall(async (request) => {
  const actor = await requireSalesAccess(request);
  const db = databaseFor(request);
  const productId = String(request.data?.productId || '').trim();
  const variantId = String(request.data?.variantId || '').trim();
  const fromLocationId = String(request.data?.fromLocationId || '').trim();
  const toLocationId = String(request.data?.toLocationId || '').trim();
  const quantity = quantityOf(request.data?.quantity);
  const note = String(request.data?.note || '').trim();
  if (!productId || !variantId || !fromLocationId || !toLocationId || quantity < 1) {
    throw new HttpsError('invalid-argument', 'Provide a product, variation, both locations, and a positive quantity.');
  }
  if (fromLocationId === toLocationId) {
    throw new HttpsError('invalid-argument', 'Choose two different locations for a stock transfer.');
  }

  const transferRef = db.collection('stockTransfers').doc();
  await db.runTransaction(async (transaction) => {
    const locations = await loadLocations(transaction, db, [fromLocationId, toLocationId]);
    const productSnapshots = await loadProductSnapshots(transaction, db, [productId]);
    const product = productSnapshots.get(productId);
    const variant = (Array.isArray(product.variants) ? product.variants : []).find((entry) => entry.id === variantId);
    if (!variant) throw new HttpsError('not-found', 'The selected variation no longer exists.');
    const deltas = [
      {
        productId,
        variantId,
        locationId: fromLocationId,
        locationName: locations.get(fromLocationId)?.name || fromLocationId,
        quantity,
        direction: -1,
        name: product.name,
        variantLabel: variant.label,
      },
      {
        productId,
        variantId,
        locationId: toLocationId,
        locationName: locations.get(toLocationId)?.name || toLocationId,
        quantity,
        direction: 1,
        name: product.name,
        variantLabel: variant.label,
      },
    ];
    const inventorySnapshots = await loadInventorySnapshots(transaction, db, deltas);
    const { products, inventories } = applyInventoryDeltas(productSnapshots, inventorySnapshots, deltas);
    const now = FieldValue.serverTimestamp();
    writeInventoryUpdates(transaction, db, products, inventories, { uid: actor.uid, name: actorName(request, actor) }, now);
    transaction.create(transferRef, {
      productId,
      productName: product.name || '',
      variantId,
      variantLabel: variant.label || '',
      fromLocationId,
      fromLocationName: locations.get(fromLocationId)?.name || fromLocationId,
      toLocationId,
      toLocationName: locations.get(toLocationId)?.name || toLocationId,
      quantity,
      note,
      createdAt: now,
      createdBy: actor.uid,
      createdByName: actorName(request, actor),
    });
  });
  return { transferId: transferRef.id };
});

exports.migrateToLocations = onCall(async (request) => {
  await requireRole(request, ['manager']);
  const db = databaseFor(request);
  const actor = await staffPermissions(request);
  const writes = [];
  writes.push({
    ref: db.doc(`locations/${DEFAULT_LOCATION_ID}`),
    data: {
      id: DEFAULT_LOCATION_ID,
      name: DEFAULT_LOCATION_NAME,
      status: 'active',
      isDefault: true,
      sortOrder: 0,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: actor.uid,
    },
    options: { merge: true },
  });

  const productsSnapshot = await db.collection('products').get();
  let migratedProducts = 0;
  for (const productSnapshot of productsSnapshot.docs) {
    const product = productSnapshot.data();
    const inventoryRef = db.doc(`locations/${DEFAULT_LOCATION_ID}/inventory/${productSnapshot.id}`);
    const existing = await inventoryRef.get();
    if (existing.exists) continue;
    const variants = {};
    for (const variant of Array.isArray(product.variants) ? product.variants : []) {
      if (variant?.id) variants[variant.id] = quantityOf(variant.stock);
    }
    writes.push({
      ref: inventoryRef,
      data: {
        locationId: DEFAULT_LOCATION_ID,
        productId: productSnapshot.id,
        variants,
        legacyStock: Object.keys(variants).length ? 0 : quantityOf(product.stock),
        createdAt: FieldValue.serverTimestamp(),
        createdBy: actor.uid,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: actor.uid,
        updatedByName: actorName(request, actor),
      },
    });
    migratedProducts += 1;
  }

  const salesSnapshot = await db.collection('sales').get();
  let backfilledSales = 0;
  for (const saleSnapshot of salesSnapshot.docs) {
    const sale = saleSnapshot.data();
    const items = Array.isArray(sale.items) ? sale.items : [];
    const needsBackfill = items.some((item) => !Array.isArray(item.allocations) || !item.allocations.length);
    if (!needsBackfill) continue;
    const locationId = sale.locationId || DEFAULT_LOCATION_ID;
    const locationName = sale.locationName || DEFAULT_LOCATION_NAME;
    writes.push({
      ref: saleSnapshot.ref,
      data: {
        locationId,
        locationName,
        items: items.map((item) => (Array.isArray(item.allocations) && item.allocations.length
          ? item
          : {
            ...item,
            locationId,
            locationName,
            allocations: [{ locationId, locationName, quantity: quantityOf(item.quantity) }],
          })),
      },
      options: { merge: true },
    });
    backfilledSales += 1;
  }

  const ordersSnapshot = await db.collection('orders').get();
  let backfilledOrders = 0;
  for (const orderSnapshot of ordersSnapshot.docs) {
    const order = orderSnapshot.data();
    const items = Array.isArray(order.items) ? order.items : [];
    const needsBackfill = items.some((item) => !Array.isArray(item.allocations) || !item.allocations.length);
    if (!needsBackfill) continue;
    const locationId = order.locationId || DEFAULT_LOCATION_ID;
    const locationName = order.locationName || DEFAULT_LOCATION_NAME;
    writes.push({
      ref: orderSnapshot.ref,
      data: {
        locationId,
        locationName,
        items: items.map((item) => (Array.isArray(item.allocations) && item.allocations.length
          ? item
          : {
            ...item,
            locationId,
            locationName,
            allocations: [{ locationId, locationName, quantity: quantityOf(item.quantity) }],
          })),
      },
      options: { merge: true },
    });
    backfilledOrders += 1;
  }

  await commitWrites(db, writes);
  return { locationId: DEFAULT_LOCATION_ID, migratedProducts, backfilledSales, backfilledOrders };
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
