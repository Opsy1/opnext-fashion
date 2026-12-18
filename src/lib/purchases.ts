import { Transaction, collection, doc, runTransaction } from 'firebase/firestore';
import { db } from './firebase';
import { ProductVariant } from '../types';

export interface PurchaseLine {
  productId: string;
  productName: string;
  variantId?: string | null;
  variantLabel?: string | null;
  variantAttributes?: Record<string, string>;
  quantity: number;
  unitCost: number;
  locationId?: string;
}

export type PurchaseDraftStatus = 'draft' | 'pending_review' | 'finalized' | 'cancelled';

export interface PurchaseDraftInput {
  locationId: string;
  vendorId: string;
  vendorName: string;
  reference: string;
  notes: string;
  items: PurchaseLine[];
}

export interface PurchaseDraftDoc extends PurchaseDraftInput {
  id: string;
  status: PurchaseDraftStatus;
  totalCost: number;
  createdBy: string;
  createdByName: string;
  createdAt?: any;
  updatedAt?: any;
  updatedBy?: string;
  updatedByName?: string;
  submittedBy?: string;
  submittedByName?: string;
  submittedAt?: any;
  finalizedBy?: string;
  finalizedByName?: string;
  finalizedAt?: any;
  purchaseId?: string;
  cancelledBy?: string;
  cancelledByName?: string;
  cancelledAt?: any;
}

const DEFAULT_LOCATION_ID = 'main';
const quantityOf = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0));
const totalOf = (items: PurchaseLine[]) => items.reduce((sum, item) => sum + Number(item.unitCost) * quantityOf(item.quantity), 0);
const locationOf = (line: PurchaseLine, fallback?: string) => String(line.locationId || fallback || DEFAULT_LOCATION_ID);

// A receipt/draft is only safe to apply to stock when it names a vendor and
// every line carries a whole quantity and a non-negative unit cost.
const assertPurchaseReady = (items: PurchaseLine[], vendorId: string, locationId: string) => {
  if (!items.length) throw new Error('Add at least one SKU to this purchase.');
  if (!vendorId) throw new Error('Choose the vendor this purchase came from.');
  if (!locationId) throw new Error('Choose the location receiving this purchase.');
  if (items.some((item) => quantityOf(item.quantity) < 1)) throw new Error('Every purchase quantity must be at least one.');
  if (items.some((item) => Number(item.unitCost) < 0 || !Number.isFinite(Number(item.unitCost)))) throw new Error('Purchase unit cost must be zero or greater.');
};

const stockMapOf = (value: unknown) => {
  const result: Record<string, number> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [variantId, quantity] of Object.entries(value as Record<string, unknown>)) {
    result[variantId] = quantityOf(quantity);
  }
  return result;
};

const loadLocation = async (transaction: Transaction, locationId: string, requireActive = true) => {
  const snapshot = await transaction.get(doc(db, 'locations', locationId));
  if (!snapshot.exists()) throw new Error('The selected receiving location no longer exists.');
  if (requireActive && snapshot.data().status === 'inactive') throw new Error('The selected receiving location is inactive.');
};

const applyLocationDelta = async (
  transaction: Transaction,
  locationId: string,
  productId: string,
  variantId: string,
  delta: number,
  productName: string,
) => {
  const inventoryRef = doc(db, 'locations', locationId, 'inventory', productId);
  const snapshot = await transaction.get(inventoryRef);
  const inventory = snapshot.exists() ? snapshot.data() : { locationId, productId, variants: {}, legacyStock: 0 };
  const variants = stockMapOf(inventory.variants);
  const nextStock = quantityOf(variants[variantId]) + delta;
  if (nextStock < 0) throw new Error(`${productName}: insufficient stock at ${locationId} for this adjustment.`);
  variants[variantId] = nextStock;
  transaction.set(inventoryRef, {
    ...inventory,
    locationId,
    productId,
    variants,
    legacyStock: quantityOf(inventory.legacyStock),
    updatedAt: new Date(),
  }, { merge: true });
};

// Increments every variation's stock and snapshots the latest unit cost. Shared
// by the direct receipt flow and by finalizing a saved draft so both paths apply
// inventory identically.
const applyReceiptToInventory = async (transaction: Transaction, items: PurchaseLine[], locationId: string) => {
  await loadLocation(transaction, locationId);
  const productRefs = new Map(
    [...new Set(items.map((item) => item.productId))]
      .map((productId) => [productId, doc(db, 'products', productId)] as const),
  );
  const snapshots = new Map<string, Record<string, any>>();
  for (const [productId, productRef] of productRefs) {
    const snapshot = await transaction.get(productRef);
    if (!snapshot.exists()) throw new Error('A product in this purchase no longer exists.');
    snapshots.set(productId, snapshot.data());
  }

  const updatedProducts = new Map<string, Record<string, any>>();
  for (const item of items) {
    const product = updatedProducts.get(item.productId) || snapshots.get(item.productId);
    if (!product) throw new Error('A product in this purchase could not be loaded.');

    if (!product.variants?.length || !item.variantId) throw new Error(`${item.productName}: configure and select a variation line before receiving stock.`);
    const variants = product.variants as ProductVariant[];
    const variantIndex = variants.findIndex((variant) => variant.id === item.variantId);
    if (variantIndex < 0) throw new Error(`${item.productName}: the selected variation no longer exists.`);
    const selectedVariant = variants[variantIndex];
    const selectedAttributes = selectedVariant.attributes || {
      ...(selectedVariant.color ? { Color: selectedVariant.color } : {}),
      ...(selectedVariant.size ? { Size: selectedVariant.size } : {}),
    };
    const stableAttributes = (value: Record<string, string>) => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))));
    if (item.variantAttributes && stableAttributes(item.variantAttributes) !== stableAttributes(selectedAttributes)) {
      throw new Error(`${item.productName}: the selected variation changed. Review the purchase.`);
    }
    const nextVariants = variants.map((variant, index) => index === variantIndex
      ? { ...variant, stock: quantityOf(variant.stock) + quantityOf(item.quantity), costPrice: Number(item.unitCost) || 0 }
      : variant);
    const stock = nextVariants.reduce((sum, variant) => sum + quantityOf(variant.stock), 0);
    // Snapshot the latest unit cost so margins stay accurate even when a
    // receipt is edited, archived or read by someone without purchase access.
    updatedProducts.set(item.productId, { ...product, variants: nextVariants, stock, isAvailable: stock > 0, costPrice: Number(item.unitCost) || 0 });
  }

  for (const [productId, product] of updatedProducts) {
    transaction.update(productRefs.get(productId)!, {
      ...(product.variants ? { variants: product.variants } : {}),
      stock: product.stock,
      isAvailable: product.isAvailable,
      costPrice: product.costPrice,
    });
  }
  for (const item of items) {
    await applyLocationDelta(transaction, locationOf(item, locationId), item.productId, item.variantId!, quantityOf(item.quantity), item.productName);
  }
};

export const receivePurchase = async (
  items: PurchaseLine[],
  vendorId: string,
  vendorName: string,
  reference: string,
  notes: string,
  locationId: string,
  receivedBy: string,
  receivedByName: string,
) => {
  assertPurchaseReady(items, vendorId, locationId);
  const locatedItems = items.map((item) => ({ ...item, locationId: locationOf(item, locationId) }));
  const purchaseRef = doc(collection(db, 'purchases'));

  await runTransaction(db, async (transaction) => {
    await applyReceiptToInventory(transaction, locatedItems, locationId);

    transaction.set(purchaseRef, {
      vendorId,
      vendorName: vendorName.trim(),
      supplier: vendorName.trim(),
      reference: reference.trim(),
      notes: notes.trim(),
      locationId,
      items: locatedItems,
      totalCost: totalOf(items),
      receivedBy,
      receivedByName,
      receivedAt: new Date(),
      status: 'received',
    });
  });

  return purchaseRef.id;
};

export const createPurchaseDraft = async (
  vendorId: string,
  vendorName: string,
  locationId: string,
  createdBy: string,
  createdByName: string,
) => {
  const draftRef = doc(collection(db, 'purchaseDrafts'));
  await runTransaction(db, async (transaction) => {
    transaction.set(draftRef, {
      vendorId,
      vendorName: vendorName.trim(),
      locationId,
      reference: '',
      notes: '',
      items: [],
      totalCost: 0,
      status: 'draft',
      createdBy,
      createdByName,
      createdAt: new Date(),
      updatedAt: new Date(),
      updatedBy: createdBy,
      updatedByName: createdByName,
    });
  });
  return draftRef.id;
};

// Autosave path for the editor. It is a no-op when the draft vanished or was
// already completed, which protects against a stale autosave landing after a
// manager finalized or cancelled the draft elsewhere.
export const savePurchaseDraft = async (
  draftId: string,
  input: PurchaseDraftInput,
  updatedBy: string,
  updatedByName: string,
) => {
  const draftRef = doc(db, 'purchaseDrafts', draftId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(draftRef);
    if (!snapshot.exists()) return;
    const status = snapshot.data().status as PurchaseDraftStatus | undefined;
    if (status === 'finalized' || status === 'cancelled') return;
    transaction.update(draftRef, {
      locationId: input.locationId,
      vendorId: input.vendorId,
      vendorName: input.vendorName.trim(),
      reference: input.reference,
      notes: input.notes,
      items: input.items,
      totalCost: totalOf(input.items),
      updatedAt: new Date(),
      updatedBy,
      updatedByName,
    });
  });
};

export const submitPurchaseDraft = async (
  draftId: string,
  submittedBy: string,
  submittedByName: string,
) => {
  const draftRef = doc(db, 'purchaseDrafts', draftId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(draftRef);
    if (!snapshot.exists()) throw new Error('This purchase draft no longer exists.');
    const draft = snapshot.data();
    if (draft.status === 'finalized') throw new Error('This draft has already been finalized.');
    if (draft.status === 'cancelled') throw new Error('This draft was cancelled.');
    assertPurchaseReady((draft.items || []) as PurchaseLine[], draft.vendorId, draft.locationId || DEFAULT_LOCATION_ID);
    transaction.update(draftRef, {
      status: 'pending_review',
      submittedBy,
      submittedByName,
      submittedAt: new Date(),
      updatedAt: new Date(),
      updatedBy: submittedBy,
      updatedByName: submittedByName,
    });
  });
};

// Applies a draft to inventory and records the matching receipt in one
// transaction, then links the two documents together.
export const finalizePurchaseDraft = async (
  draftId: string,
  finalizedBy: string,
  finalizedByName: string,
) => {
  const draftRef = doc(db, 'purchaseDrafts', draftId);
  const purchaseRef = doc(collection(db, 'purchases'));
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(draftRef);
    if (!snapshot.exists()) throw new Error('This purchase draft no longer exists.');
    const draft = snapshot.data();
    if (draft.status === 'finalized') throw new Error('This draft has already been finalized.');
    if (draft.status === 'cancelled') throw new Error('This cancelled draft cannot be finalized.');
    const locationId = draft.locationId || DEFAULT_LOCATION_ID;
    const items = ((draft.items || []) as PurchaseLine[]).map((item) => ({ ...item, locationId: locationOf(item, locationId) }));
    assertPurchaseReady(items, draft.vendorId, locationId);

    await applyReceiptToInventory(transaction, items, locationId);

    transaction.set(purchaseRef, {
      vendorId: draft.vendorId,
      vendorName: String(draft.vendorName || '').trim(),
      supplier: String(draft.vendorName || '').trim(),
      reference: String(draft.reference || '').trim(),
      notes: String(draft.notes || '').trim(),
      locationId,
      items,
      totalCost: totalOf(items),
      receivedBy: finalizedBy,
      receivedByName: finalizedByName,
      receivedAt: new Date(),
      status: 'received',
      draftId,
      draftedBy: draft.createdBy || null,
      draftedByName: draft.createdByName || null,
    });
    transaction.update(draftRef, {
      status: 'finalized',
      finalizedBy,
      finalizedByName,
      finalizedAt: new Date(),
      purchaseId: purchaseRef.id,
      updatedAt: new Date(),
      updatedBy: finalizedBy,
      updatedByName: finalizedByName,
    });
  });
  return purchaseRef.id;
};

export const cancelPurchaseDraft = async (
  draftId: string,
  cancelledBy: string,
  cancelledByName: string,
) => {
  const draftRef = doc(db, 'purchaseDrafts', draftId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(draftRef);
    if (!snapshot.exists()) return;
    if (snapshot.data().status === 'finalized') throw new Error('A finalized draft cannot be cancelled.');
    transaction.update(draftRef, {
      status: 'cancelled',
      cancelledBy,
      cancelledByName,
      cancelledAt: new Date(),
      updatedAt: new Date(),
      updatedBy: cancelledBy,
      updatedByName: cancelledByName,
    });
  });
};

export const deletePurchaseDraft = async (draftId: string) => {
  const draftRef = doc(db, 'purchaseDrafts', draftId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(draftRef);
    if (!snapshot.exists()) return;
    if (snapshot.data().status === 'finalized') throw new Error('A finalized draft is kept for the audit trail.');
    transaction.delete(draftRef);
  });
};

export const revisePurchase = async (
  purchaseId: string,
  items: PurchaseLine[],
  vendorId: string,
  vendorName: string,
  reference: string,
  notes: string,
  locationId: string,
  updatedBy: string,
  updatedByName: string,
) => {
  if (!items.length) throw new Error('A receipt needs at least one item. Use Reverse receipt to cancel it completely.');
  if (!vendorId) throw new Error('Choose a vendor.');
  if (!locationId) throw new Error('Choose the location receiving this purchase.');
  if (items.some((item) => quantityOf(item.quantity) < 1 || !Number.isFinite(Number(item.unitCost)) || Number(item.unitCost) < 0)) throw new Error('Check each item quantity and unit cost.');
  const purchaseRef = doc(db, 'purchases', purchaseId);
  await runTransaction(db, async (transaction) => {
    const purchaseSnapshot = await transaction.get(purchaseRef);
    if (!purchaseSnapshot.exists()) throw new Error('This purchase receipt no longer exists.');
    const purchase = purchaseSnapshot.data();
    if (purchase.status === 'reversed') throw new Error('A reversed receipt cannot be edited.');
    const oldItems = (purchase.items || []) as PurchaseLine[];
    const purchaseLocationId = purchase.locationId || DEFAULT_LOCATION_ID;
    const locatedItems = items.map((item) => ({ ...item, locationId: locationOf(item, locationId) }));
    const productIds = [...new Set([...oldItems, ...locatedItems].map((item) => item.productId))];
    const productRefs = new Map(productIds.map((id) => [id, doc(db, 'products', id)]));
    const productSnapshots = new Map<string, Record<string, any>>();
    for (const [id, ref] of productRefs) {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) throw new Error('A product in this receipt no longer exists.');
      productSnapshots.set(id, snapshot.data());
    }

    const deltas = new Map<string, number>();
    const costUpdates = new Map<string, number>();
    const inventoryDeltas = new Map<string, { locationId: string; productId: string; variantId: string; delta: number; name: string }>();
    for (const line of oldItems) {
      if (!line.variantId) continue;
      const key = `${line.productId}:${line.variantId}`;
      deltas.set(key, (deltas.get(key) || 0) - quantityOf(line.quantity));
      const itemLocationId = locationOf(line, purchaseLocationId);
      const inventoryKey = `${itemLocationId}:${key}`;
      const current = inventoryDeltas.get(inventoryKey) || { locationId: itemLocationId, productId: line.productId, variantId: line.variantId, delta: 0, name: line.productName };
      current.delta -= quantityOf(line.quantity);
      inventoryDeltas.set(inventoryKey, current);
    }
    for (const line of locatedItems) {
      if (!line.variantId) throw new Error(`${line.productName}: a variation is required.`);
      const key = `${line.productId}:${line.variantId}`;
      deltas.set(key, (deltas.get(key) || 0) + quantityOf(line.quantity));
      costUpdates.set(key, Number(line.unitCost));
      const itemLocationId = locationOf(line, locationId);
      const inventoryKey = `${itemLocationId}:${key}`;
      const current = inventoryDeltas.get(inventoryKey) || { locationId: itemLocationId, productId: line.productId, variantId: line.variantId, delta: 0, name: line.productName };
      current.delta += quantityOf(line.quantity);
      inventoryDeltas.set(inventoryKey, current);
    }

    const updatedProducts = new Map<string, Record<string, any>>();
    for (const [key, delta] of deltas) {
      const splitAt = key.lastIndexOf(':');
      const productId = key.slice(0, splitAt);
      const variantId = key.slice(splitAt + 1);
      const product = updatedProducts.get(productId) || productSnapshots.get(productId);
      if (!product) throw new Error('A product in this receipt could not be loaded.');
      const variants = (product.variants || []).map((variant: ProductVariant) => {
        if (variant.id !== variantId) return variant;
        const stock = quantityOf(variant.stock) + delta;
        if (stock < 0) throw new Error(`${product.name}: the corrected receipt would reduce stock below zero because some units have already been sold or adjusted.`);
        const costPrice = costUpdates.get(key);
        return { ...variant, stock, ...(costPrice === undefined ? {} : { costPrice }) };
      });
      if (!variants.some((variant: ProductVariant) => variant.id === variantId)) throw new Error(`${product.name}: a variation from this receipt no longer exists.`);
      const stock = variants.reduce((sum: number, variant: ProductVariant) => sum + quantityOf(variant.stock), 0);
      updatedProducts.set(productId, { ...product, variants, stock, isAvailable: stock > 0 });
    }
    for (const [productId, product] of updatedProducts) transaction.update(productRefs.get(productId)!, { variants: product.variants, stock: product.stock, isAvailable: product.isAvailable });
    for (const change of inventoryDeltas.values()) {
      if (!change.delta) continue;
      await loadLocation(transaction, change.locationId, change.delta > 0);
      await applyLocationDelta(transaction, change.locationId, change.productId, change.variantId, change.delta, change.name);
    }

    const totalCost = items.reduce((sum, item) => sum + Number(item.unitCost) * quantityOf(item.quantity), 0);
    transaction.update(purchaseRef, { locationId, vendorId, vendorName: vendorName.trim(), supplier: vendorName.trim(), reference: reference.trim(), notes: notes.trim(), items: locatedItems, totalCost, updatedAt: new Date(), updatedBy, updatedByName });
  });
};

export const reversePurchase = async (purchaseId: string, reversedBy: string, reversedByName: string) => {
  const purchaseRef = doc(db, 'purchases', purchaseId);
  await runTransaction(db, async (transaction) => {
    const purchaseSnapshot = await transaction.get(purchaseRef);
    if (!purchaseSnapshot.exists()) throw new Error('This purchase receipt no longer exists.');
    const purchase = purchaseSnapshot.data();
    if (purchase.status === 'reversed') throw new Error('This receipt has already been reversed.');
    const items = (purchase.items || []) as PurchaseLine[];
    const purchaseLocationId = purchase.locationId || DEFAULT_LOCATION_ID;
    const productRefs = new Map([...new Set(items.map((item) => item.productId))].map((id) => [id, doc(db, 'products', id)]));
    const products = new Map<string, Record<string, any>>();
    for (const [id, ref] of productRefs) {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) throw new Error('A product in this receipt no longer exists.');
      products.set(id, snapshot.data());
    }
    const quantities = new Map<string, number>();
    const locationQuantities = new Map<string, { locationId: string; productId: string; variantId: string; quantity: number; name: string }>();
    for (const line of items) {
      if (!line.variantId) throw new Error(`${line.productName}: the variation is missing, so this receipt cannot be safely reversed.`);
      const key = `${line.productId}:${line.variantId}`;
      quantities.set(key, (quantities.get(key) || 0) + quantityOf(line.quantity));
      const itemLocationId = locationOf(line, purchaseLocationId);
      const locationKey = `${itemLocationId}:${key}`;
      const current = locationQuantities.get(locationKey) || { locationId: itemLocationId, productId: line.productId, variantId: line.variantId, quantity: 0, name: line.productName };
      current.quantity += quantityOf(line.quantity);
      locationQuantities.set(locationKey, current);
    }
    const updated = new Map<string, Record<string, any>>();
    for (const [key, quantity] of quantities) {
      const splitAt = key.lastIndexOf(':');
      const productId = key.slice(0, splitAt);
      const variantId = key.slice(splitAt + 1);
      const product = updated.get(productId) || products.get(productId);
      const variants = (product?.variants || []).map((variant: ProductVariant) => {
        if (variant.id !== variantId) return variant;
        const stock = quantityOf(variant.stock) - quantity;
        if (stock < 0) throw new Error(`${product?.name || 'Product'}: only ${quantityOf(variant.stock)} units remain, so the receipt cannot be reversed without making stock negative.`);
        return { ...variant, stock };
      });
      if (!variants.some((variant: ProductVariant) => variant.id === variantId)) throw new Error(`${product?.name || 'Product'}: a variation from this receipt no longer exists.`);
      const stock = variants.reduce((sum: number, variant: ProductVariant) => sum + quantityOf(variant.stock), 0);
      updated.set(productId, { ...product, variants, stock, isAvailable: stock > 0 });
    }
    for (const [productId, product] of updated) transaction.update(productRefs.get(productId)!, { variants: product.variants, stock: product.stock, isAvailable: product.isAvailable });
    for (const change of locationQuantities.values()) {
      await loadLocation(transaction, change.locationId, false);
      await applyLocationDelta(transaction, change.locationId, change.productId, change.variantId, -change.quantity, change.name);
    }
    transaction.update(purchaseRef, { status: 'reversed', reversedAt: new Date(), reversedBy, reversedByName });
  });
};
