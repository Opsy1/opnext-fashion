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
      receivedAt: new Date(),
      status: 'received',
    });
  });

  return purchaseRef.id;
};
