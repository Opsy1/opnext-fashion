import { httpsCallable } from 'firebase/functions';
import { functions } from './firebase';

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

export const createManualSale = async (
  items: SaleLineInput[],
  paymentMethod: PaymentMethod,
  paymentAccountId: string | null,
  customerName: string,
  adjustment: { type: 'discount' | 'surcharge' | 'none'; amount: number; reason: string },
  locationId: string,
) => {
  if (items.length === 0) throw new Error('Add at least one item to the sale.');
  if (!locationId) throw new Error('Choose the location for this sale.');
  if (paymentMethod === 'bank_transfer' && !paymentAccountId) {
    throw new Error('Choose which bank account received this transfer.');
  }

  // Recorded server side so attendants can sell without being able to write to
  // the products collection, and so cost of goods is captured authoritatively.
  const recordSale = httpsCallable<{
    items: SaleLineInput[];
    paymentMethod: PaymentMethod;
    paymentAccountId: string | null;
    customerName: string;
    adjustment: { type: 'discount' | 'surcharge' | 'none'; amount: number; reason: string };
    locationId: string;
  }, { saleId: string }>(functions, 'recordSale');

  const result = await recordSale({ items, paymentMethod, paymentAccountId, customerName: customerName.trim(), adjustment, locationId });
  return result.data.saleId;
};


export type StockAllocationInput = { itemIndex: number; lines: Array<{ locationId: string; quantity: number }> };

export const approveOrder = async (
  orderId: string,
  paymentConfirmed: boolean,
  allocations?: StockAllocationInput[],
) => {
  const completeOrder = httpsCallable<{
    orderId: string;
    paymentConfirmed: boolean;
    allocations?: StockAllocationInput[];
  }, { saleId: string; allocations?: Array<Array<{ locationId: string; locationName?: string; quantity: number }>> }>(functions, 'completeOrder');
  const result = await completeOrder({ orderId, paymentConfirmed, ...(allocations ? { allocations } : {}) });
  return result.data;
};

export const transferStock = async (
  productId: string,
  variantId: string,
  quantity: number,
  fromLocationId: string,
  toLocationId: string,
  note: string,
) => {
  const transfer = httpsCallable<{
    productId: string;
    variantId: string;
    quantity: number;
    fromLocationId: string;
    toLocationId: string;
    note: string;
  }, { transferId: string }>(functions, 'transferStock');
  const result = await transfer({ productId, variantId, quantity, fromLocationId, toLocationId, note });
  return result.data.transferId;
};

export const migrateToLocations = async () => {
  const migrate = httpsCallable<Record<string, never>, {
    locationId: string;
    migratedProducts: number;
    backfilledSales: number;
    backfilledOrders: number;
  }>(functions, 'migrateToLocations');
  const result = await migrate({});
  return result.data;
};

export const returnSaleItems = async (
  saleId: string,
  reason: string,
  items: Array<{ originalIndex: number; quantity: number }>,
) => {
  const returnSale = httpsCallable<{
    saleId: string;
    reason: string;
    items: Array<{ originalIndex: number; quantity: number }>;
  }, { saleId: string; returnId: string }>(functions, 'returnSaleItems');
  const result = await returnSale({ saleId, reason: reason.trim(), items });
  return result.data;
};
