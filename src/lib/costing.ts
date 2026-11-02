export interface PurchaseCostLine {
  productId?: string;
  variantId?: string | null;
  unitCost?: number;
}

export interface PurchaseCostRecord {
  receivedAt?: unknown;
  status?: string;
  items?: PurchaseCostLine[];
}

const dateValue = (value: any) => (value?.toDate ? value.toDate() : new Date(value || 0));

// A fully returned sale has no remaining revenue, so it carries no cost and no
// margin. Treating it as zero keeps old records (where costTotal was left set
// after the return) consistent with newly returned sales.
const isFullyReturned = (sale: any) => sale?.status === 'returned' || Number(sale?.total) <= 0;

export const latestUnitCostByProduct = (purchases: PurchaseCostRecord[]): Record<string, number> => {
  const newestFirst = [...purchases].filter((purchase) => purchase.status !== 'reversed').sort(
    (left, right) => dateValue(right.receivedAt).getTime() - dateValue(left.receivedAt).getTime(),
  );

  const costs: Record<string, number> = {};
  for (const purchase of newestFirst) {
    for (const line of purchase.items || []) {
      const productId = String(line.productId || '');
      const unitCost = Number(line.unitCost);
      if (!productId || !Number.isFinite(unitCost) || unitCost < 0) continue;
      if (productId in costs) continue;
      costs[productId] = unitCost;
    }
  }
  return costs;
};

export const marginPercent = (sellingPrice: number, unitCost: number): number | null => {
  const price = Number(sellingPrice);
  const cost = Number(unitCost);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(cost)) return null;
  return ((price - cost) / price) * 100;
};

export const historicalSaleCost = (sale: any, purchases: PurchaseCostRecord[]): number | null => {
  if (isFullyReturned(sale)) return 0;
  if (Number(sale?.costTotal) > 0) return Number(sale.costTotal);
  const items = Array.isArray(sale?.items) ? sale.items : [];
  if (!items.length) return sale?.costTotal != null && Number(sale.costTotal) > 0 ? Number(sale.costTotal) : null;
  const soldAt = dateValue(sale.createdAt).getTime();
  const receivedBeforeSale = [...purchases]
    .filter((purchase) => purchase.status !== 'reversed' && dateValue(purchase.receivedAt).getTime() <= soldAt)
    .sort((left, right) => dateValue(right.receivedAt).getTime() - dateValue(left.receivedAt).getTime());
  let total = 0;

  for (const item of items) {
    const quantity = Math.max(0, Number(item.quantity) || 0);
    let unitCost = item.unitCost == null ? NaN : Number(item.unitCost);
    if (!Number.isFinite(unitCost)) {
      for (const purchase of receivedBeforeSale) {
        const lines = purchase.items || [];
        const line = lines.find((entry) => item.variantId && entry.variantId === item.variantId)
          || lines.find((entry) => entry.productId === item.productId && !entry.variantId);
        if (line && Number.isFinite(Number(line.unitCost))) {
          unitCost = Number(line.unitCost);
          break;
        }
      }
    }
    if (!Number.isFinite(unitCost) || unitCost < 0) return null;
    total += unitCost * quantity;
  }
  return Number(total.toFixed(2));
};
