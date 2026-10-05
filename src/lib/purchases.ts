import { collection, doc, runTransaction } from 'firebase/firestore';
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
}

const quantityOf = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0));

export const receivePurchase = async (
  items: PurchaseLine[],
  vendorId: string,
  vendorName: string,
  reference: string,
  notes: string,
  receivedBy: string,
  receivedByName: string,
) => {
  if (items.length === 0) throw new Error('Add at least one SKU to this purchase.');
  if (!vendorId) throw new Error('Choose the vendor this purchase came from.');
  if (items.some((item) => quantityOf(item.quantity) < 1)) throw new Error('Every purchase quantity must be at least one.');
  if (items.some((item) => Number(item.unitCost) < 0 || !Number.isFinite(Number(item.unitCost)))) throw new Error('Purchase unit cost must be zero or greater.');

  const productRefs = new Map(
    [...new Set(items.map((item) => item.productId))]
      .map((productId) => [productId, doc(db, 'products', productId)] as const),
  );
  const purchaseRef = doc(collection(db, 'purchases'));

  await runTransaction(db, async (transaction) => {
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

    const totalCost = items.reduce((sum, item) => sum + (Number(item.unitCost) * quantityOf(item.quantity)), 0);
    transaction.set(purchaseRef, {
      vendorId,
      vendorName: vendorName.trim(),
      supplier: vendorName.trim(),
      reference: reference.trim(),
      notes: notes.trim(),
      items,
      totalCost,
      receivedBy,
      receivedByName,
      receivedAt: new Date(),
      status: 'received',
    });
  });

  return purchaseRef.id;
};

export const revisePurchase = async (
  purchaseId: string,
  items: PurchaseLine[],
  vendorId: string,
  vendorName: string,
  reference: string,
  notes: string,
  updatedBy: string,
  updatedByName: string,
) => {
  if (!items.length) throw new Error('A receipt needs at least one item. Use Reverse receipt to cancel it completely.');
  if (!vendorId) throw new Error('Choose a vendor.');
  if (items.some((item) => quantityOf(item.quantity) < 1 || !Number.isFinite(Number(item.unitCost)) || Number(item.unitCost) < 0)) throw new Error('Check each item quantity and unit cost.');
  const purchaseRef = doc(db, 'purchases', purchaseId);
  await runTransaction(db, async (transaction) => {
    const purchaseSnapshot = await transaction.get(purchaseRef);
    if (!purchaseSnapshot.exists()) throw new Error('This purchase receipt no longer exists.');
    const purchase = purchaseSnapshot.data();
    if (purchase.status === 'reversed') throw new Error('A reversed receipt cannot be edited.');
    const oldItems = (purchase.items || []) as PurchaseLine[];
    const productIds = [...new Set([...oldItems, ...items].map((item) => item.productId))];
    const productRefs = new Map(productIds.map((id) => [id, doc(db, 'products', id)]));
    const productSnapshots = new Map<string, Record<string, any>>();
    for (const [id, ref] of productRefs) {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) throw new Error('A product in this receipt no longer exists.');
      productSnapshots.set(id, snapshot.data());
    }

    const deltas = new Map<string, number>();
    const costUpdates = new Map<string, number>();
    for (const line of oldItems) if (line.variantId) {
      const key = `${line.productId}:${line.variantId}`;
      deltas.set(key, (deltas.get(key) || 0) - quantityOf(line.quantity));
    }
    for (const line of items) {
      if (!line.variantId) throw new Error(`${line.productName}: a variation is required.`);
      const key = `${line.productId}:${line.variantId}`;
      deltas.set(key, (deltas.get(key) || 0) + quantityOf(line.quantity));
      costUpdates.set(key, Number(line.unitCost));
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

    const totalCost = items.reduce((sum, item) => sum + Number(item.unitCost) * quantityOf(item.quantity), 0);
    transaction.update(purchaseRef, { vendorId, vendorName: vendorName.trim(), supplier: vendorName.trim(), reference: reference.trim(), notes: notes.trim(), items, totalCost, updatedAt: new Date(), updatedBy, updatedByName });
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
    const productRefs = new Map([...new Set(items.map((item) => item.productId))].map((id) => [id, doc(db, 'products', id)]));
    const products = new Map<string, Record<string, any>>();
    for (const [id, ref] of productRefs) {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists()) throw new Error('A product in this receipt no longer exists.');
      products.set(id, snapshot.data());
    }
    const quantities = new Map<string, number>();
    for (const line of items) {
      if (!line.variantId) throw new Error(`${line.productName}: the variation is missing, so this receipt cannot be safely reversed.`);
      const key = `${line.productId}:${line.variantId}`;
      quantities.set(key, (quantities.get(key) || 0) + quantityOf(line.quantity));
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
    transaction.update(purchaseRef, { status: 'reversed', reversedAt: new Date(), reversedBy, reversedByName });
  });
};
