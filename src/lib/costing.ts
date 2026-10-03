export interface PurchaseCostLine {
  productId?: string;
  unitCost?: number;
}

export interface PurchaseCostRecord {
  receivedAt?: unknown;
  items?: PurchaseCostLine[];
}

const dateValue = (value: any) => (value?.toDate ? value.toDate() : new Date(value || 0));

export const latestUnitCostByProduct = (purchases: PurchaseCostRecord[]): Record<string, number> => {
  const newestFirst = [...purchases].sort(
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
