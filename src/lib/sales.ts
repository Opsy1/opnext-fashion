import {
  collection,
  doc,
  runTransaction,
  DocumentData,
} from 'firebase/firestore';
import { db } from './firebase';
import { ProductVariant } from '../types';

export type PaymentMethod = 'bank_transfer' | 'cash';

export interface SaleLineInput {
  productId: string;
  name: string;
  imageUrl?: string | null;
  quantity: number;
  price: number;
  variantId?: string | null;
  variantLabel?: string | null;
  variantAttributes?: Record<string, string>;
  size?: string | null;
  color?: string | null;
}

const quantityOf = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0));

const currentUnitPrice = (product: DocumentData, line: SaleLineInput) => {
  const price = Number(product.price) || 0;
  if (line.variantId) {
    const variant = ((product.variants || []) as ProductVariant[]).find((entry) => entry.id === line.variantId);
    if (!variant) throw new Error(`${line.name}: the selected variant no longer exists.`);
    const attributes = variant.attributes || {
      ...(variant.color ? { Color: variant.color } : {}),
      ...(variant.size ? { Size: variant.size } : {}),
    };
    const stableAttributes = (value: Record<string, string>) => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))));
    if (line.variantAttributes && stableAttributes(line.variantAttributes) !== stableAttributes(attributes)) {
      throw new Error(`${line.name}: the selected variation changed. Review the sale.`);
    }
  }
  if (Math.abs(price - Number(line.price)) > 0.01) {
    throw new Error(`${line.name}: the price changed. Review the order before completing it.`);
  }
  return price;
};

const adjustInventory = (
  product: DocumentData,
  line: SaleLineInput,
  direction: -1 | 1,
) => {
  const quantity = quantityOf(line.quantity);
  if (quantity < 1) throw new Error('Sale quantities must be at least one.');
  if (direction < 0 && product.status === 'inactive') throw new Error(`${line.name} is inactive and cannot be sold.`);

  if (product.variants?.length && !line.variantId) {
    throw new Error(`${line.name}: choose a specific size and color before completing this sale.`);
  }

  if (!product.variants?.length && direction < 0) {
    throw new Error(`${line.name}: configure variation-level inventory before selling this item.`);
  }

  if (line.variantId) {
    const variants = (product.variants || []) as ProductVariant[];
    const variantIndex = variants.findIndex((variant) => variant.id === line.variantId);
    if (variantIndex < 0) throw new Error(`${line.name}: the selected variant no longer exists.`);

    const variant = variants[variantIndex];
    const nextStock = quantityOf(variant.stock) + (direction * quantity);
    if (nextStock < 0) {
      throw new Error(`${line.name} (${line.variantLabel || variant.label}) has only ${quantityOf(variant.stock)} left.`);
    }

    const updatedVariants = variants.map((entry, index) => index === variantIndex
      ? { ...entry, stock: nextStock }
      : entry);
    const stock = updatedVariants.reduce((sum, entry) => sum + quantityOf(entry.stock), 0);
    return { variants: updatedVariants, stock, isAvailable: stock > 0 };
  }

  const stock = quantityOf(product.stock) + (direction * quantity);
  if (stock < 0) throw new Error(`${line.name} has only ${quantityOf(product.stock)} left.`);
  return { stock, isAvailable: stock > 0 };
};

const productReferences = (items: SaleLineInput[]) => new Map(
  [...new Set(items.map((item) => item.productId))]
    .map((productId) => [productId, doc(db, 'products', productId)] as const),
);

export const completePendingOrder = async (orderId: string, operatorId: string) => {
  const orderRef = doc(db, 'orders', orderId);
  const saleRef = doc(collection(db, 'sales'));

  await runTransaction(db, async (transaction) => {
    const orderSnapshot = await transaction.get(orderRef);
    if (!orderSnapshot.exists()) throw new Error('Order not found.');
    const order = orderSnapshot.data();
    if (order.status !== 'pending') throw new Error('This order has already been processed.');

    const items = (order.items || []) as SaleLineInput[];
    if (items.length === 0) throw new Error('This order has no items.');
    const references = productReferences(items);
    const productSnapshots = new Map<string, DocumentData>();
    for (const [productId, productRef] of references) {
      const snapshot = await transaction.get(productRef);
      if (!snapshot.exists()) throw new Error('A product in this order no longer exists.');
      productSnapshots.set(productId, snapshot.data());
    }

    const updatedProducts = new Map<string, DocumentData>();
    let verifiedTotal = 0;
    for (const item of items) {
      const product = updatedProducts.get(item.productId) || productSnapshots.get(item.productId);
      if (!product) throw new Error('A product in this order could not be loaded.');
      verifiedTotal += currentUnitPrice(product, item) * quantityOf(item.quantity);
      updatedProducts.set(item.productId, {
        ...product,
        ...adjustInventory(product, item, -1),
      });
    }
    if (Math.abs(verifiedTotal - Number(order.total)) > 0.01) {
      throw new Error('The order total does not match current product prices. Review it before completing.');
    }

    for (const [productId, product] of updatedProducts) {
      transaction.update(references.get(productId)!, {
        ...(product.variants ? { variants: product.variants } : {}),
        stock: product.stock,
        isAvailable: product.isAvailable,
      });
    }

    const now = new Date();
    const sale = {
      orderId,
      userId: order.userId || null,
      customerName: order.customerName || order.email || '',
      items,
      total: verifiedTotal,
      paymentMethod: order.paymentMethod || 'bank_transfer',
      paymentStatus: 'confirmed',
      status: 'completed',
      source: 'online_order',
      createdAt: now,
      completedAt: now,
      completedBy: operatorId,
    };
    transaction.set(saleRef, sale);
    transaction.update(orderRef, {
      status: 'completed',
      paymentStatus: 'confirmed',
      saleId: saleRef.id,
      completedAt: now,
      completedBy: operatorId,
    });
  });

  return saleRef.id;
};

export const createManualSale = async (
  items: SaleLineInput[],
  paymentMethod: PaymentMethod,
  customerName: string,
  operatorId: string,
) => {
  if (items.length === 0) throw new Error('Add at least one item to the sale.');
  const references = productReferences(items);
  const saleRef = doc(collection(db, 'sales'));

  await runTransaction(db, async (transaction) => {
    const productSnapshots = new Map<string, DocumentData>();
    for (const [productId, productRef] of references) {
      const snapshot = await transaction.get(productRef);
      if (!snapshot.exists()) throw new Error('A product in this sale no longer exists.');
      productSnapshots.set(productId, snapshot.data());
    }

    const updatedProducts = new Map<string, DocumentData>();
    let verifiedTotal = 0;
    for (const item of items) {
      const product = updatedProducts.get(item.productId) || productSnapshots.get(item.productId);
      if (!product) throw new Error('A product in this sale could not be loaded.');
      verifiedTotal += currentUnitPrice(product, item) * quantityOf(item.quantity);
      updatedProducts.set(item.productId, {
        ...product,
        ...adjustInventory(product, item, -1),
      });
    }

    for (const [productId, product] of updatedProducts) {
      transaction.update(references.get(productId)!, {
        ...(product.variants ? { variants: product.variants } : {}),
        stock: product.stock,
        isAvailable: product.isAvailable,
      });
    }

    const now = new Date();
    transaction.set(saleRef, {
      userId: null,
      customerName,
      items,
      total: verifiedTotal,
      paymentMethod,
      paymentStatus: 'confirmed',
      status: 'completed',
      source: 'manual',
      createdAt: now,
      completedAt: now,
      completedBy: operatorId,
    });
  });

  return saleRef.id;
};

export const reverseSale = async (saleId: string, reason: string, operatorId: string) => {
  const saleRef = doc(db, 'sales', saleId);

  await runTransaction(db, async (transaction) => {
    const saleSnapshot = await transaction.get(saleRef);
    if (!saleSnapshot.exists()) throw new Error('Sale not found.');
    const sale = saleSnapshot.data();
    if (sale.status !== 'completed') throw new Error('Only completed sales can be reversed.');

    const items = (sale.items || []) as SaleLineInput[];
    const references = productReferences(items);
    const productSnapshots = new Map<string, DocumentData>();
    for (const [productId, productRef] of references) {
      const snapshot = await transaction.get(productRef);
      if (!snapshot.exists()) throw new Error('A product in this sale no longer exists.');
      productSnapshots.set(productId, snapshot.data());
    }

    const orderRef = sale.orderId ? doc(db, 'orders', sale.orderId) : null;
    const orderSnapshot = orderRef ? await transaction.get(orderRef) : null;

    const updatedProducts = new Map<string, DocumentData>();
    for (const item of items) {
      const product = updatedProducts.get(item.productId) || productSnapshots.get(item.productId);
      if (!product) throw new Error('A product in this sale could not be loaded.');
      updatedProducts.set(item.productId, {
        ...product,
        ...adjustInventory(product, item, 1),
      });
    }

    for (const [productId, product] of updatedProducts) {
      transaction.update(references.get(productId)!, {
        ...(product.variants ? { variants: product.variants } : {}),
        stock: product.stock,
        isAvailable: product.isAvailable,
      });
    }

    const now = new Date();
    transaction.update(saleRef, {
      status: 'reversed',
      reversedAt: now,
      reversedBy: operatorId,
      reversalReason: reason.trim(),
    });
    if (orderRef && orderSnapshot?.exists()) {
      transaction.update(orderRef, {
        status: 'reversed',
        paymentStatus: 'reversal_recorded',
        reversedAt: now,
        reversalReason: reason.trim(),
      });
    }
  });
};