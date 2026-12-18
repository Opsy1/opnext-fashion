import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, enableNetwork, getDoc, getDocs, onSnapshot, setDoc, updateDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { ArrowLeft, ArrowRight, Banknote, Box, Check, Download, Eye, Minus, PackageCheck, Pencil, Plus, Power, RotateCcw, Search, Store, Trash2, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { db, functions } from '../lib/firebase';
import { Product, StoreLocation } from '../types';
import { approveOrder, createManualSale, PaymentMethod, returnSaleItems, SaleLineInput, StockAllocationInput } from '../lib/sales';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import {
  PurchaseDraftDoc,
  PurchaseDraftInput,
  PurchaseDraftStatus,
  PurchaseLine,
  cancelPurchaseDraft,
  createPurchaseDraft,
  deletePurchaseDraft,
  finalizePurchaseDraft,
  revisePurchase,
  reversePurchase,
  savePurchaseDraft,
  submitPurchaseDraft,
} from '../lib/purchases';
import { historicalSaleCost, latestUnitCostByProduct } from '../lib/costing';
import { getVariantLabel } from '../lib/products';
import { normalizeCategoryName } from '../lib/categories';
import {
  BankAccount,
  StorePaymentSettings,
  describeTender,
  emptyPaymentSettings,
  enabledBankAccounts,
  findBankAccount,
  newBankAccountId,
  normalizeBankAccounts,
} from '../lib/payment-accounts';

const DEFAULT_CUSTOMER_NAME = 'Walk-in Customer';

export interface Vendor {
  id: string;
  name: string;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
  notes?: string;
  status?: 'active' | 'inactive';
  createdAt?: any;
}

interface AdminOperationsProps {
  products: Product[];
  locations: StoreLocation[];
  operatorId: string;
  operatorName: string;
  isManager: boolean;
  canSell?: boolean;
  canApproveOrders?: boolean;
  canSplitOrders?: boolean;
  activeTab: 'overview' | 'orders' | 'locations' | 'inventory' | 'categories' | 'purchases' | 'sales' | 'pos' | 'payments' | 'staff' | 'vendors' | 'customers' | 'reports' | 'settings';
  onInventoryChanged: () => void;
  onPurchaseCostsChange?: (costs: Record<string, number>) => void;
}

const money = (value: number) => `₦${Number(value || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateValue = (value: any) => value?.toDate ? value.toDate() : new Date(value || 0);
const locationVariantStock = (data: any) => {
  const variants = data?.variants && typeof data.variants === 'object' && !Array.isArray(data.variants) ? data.variants : {};
  if (Object.keys(variants).length > 0) return variants;
  const legacy = Math.max(0, Math.floor(Number(data?.legacyStock) || 0));
  return legacy > 0 ? { '': legacy } : {};
};
const emptyVendorForm = { name: '', contactName: '', phone: '', email: '', address: '', notes: '' };
const isOfflineError = (error: unknown) => {
  const code = (error as { code?: string } | null)?.code;
  const message = String((error as Error | null)?.message ?? error ?? '');
  return code === 'unavailable' || code === 'offline' || /offline|network|internet connection/i.test(message);
};
type SalesDatePreset = 'today' | 'this_month' | 'last_month' | 'this_year' | 'custom';
interface SalesByItemRow {
  productId: string;
  name: string;
  category: string;
  imageUrl: string;
  saleCount: number;
  variants: { id: string; label: string; units: number }[];
  unitsSold: number;
  unitsReturned: number;
  lastSoldAt: number;
}
const dateInputValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const dateRangeFor = (preset: SalesDatePreset, from: string, to: string) => {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  if (preset === 'today') return { from: startOfToday, to: endOfToday };
  if (preset === 'this_month') return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: endOfToday };
  if (preset === 'last_month') return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999) };
  if (preset === 'this_year') return { from: new Date(now.getFullYear(), 0, 1), to: endOfToday };
  return {
    from: from ? new Date(`${from}T00:00:00`) : null,
    to: to ? new Date(`${to}T23:59:59.999`) : null,
  };
};

// One-time import of the old single-draft scratchpad (stored under the
// operator's uid in localStorage and the purchaseDrafts collection).
const LEGACY_PURCHASE_DRAFT_PREFIX = 'lamlad:purchase-draft:';
const LEGACY_PURCHASE_DRAFT_MIGRATED_PREFIX = 'lamlad:purchase-drafts-migrated:';
interface LegacyPurchaseDraft {
  lines: PurchaseLine[];
  vendorId: string;
  reference: string;
  notes: string;
  updatedAt?: number;
}
const emptyLegacyPurchaseDraft: LegacyPurchaseDraft = { lines: [], vendorId: '', reference: '', notes: '', updatedAt: 0 };
const legacyPurchaseDraftKey = (operatorId: string) => `${LEGACY_PURCHASE_DRAFT_PREFIX}${operatorId}`;
const legacyDraftMigrationKey = (operatorId: string) => `${LEGACY_PURCHASE_DRAFT_MIGRATED_PREFIX}${operatorId}`;
const normalizeLegacyPurchaseDraft = (value: any): LegacyPurchaseDraft => {
  if (!value || typeof value !== 'object') return { ...emptyLegacyPurchaseDraft };
  return {
    lines: Array.isArray(value.lines)
      ? value.lines.filter((line: any) => line && typeof line.productId === 'string' && line.variantId)
      : [],
    vendorId: typeof value.vendorId === 'string' ? value.vendorId : '',
    reference: typeof value.reference === 'string' ? value.reference : '',
    notes: typeof value.notes === 'string' ? value.notes : '',
    updatedAt: Number(value.updatedAt) || 0,
  };
};
const readLegacyPurchaseDraft = (operatorId: string): LegacyPurchaseDraft => {
  if (typeof window === 'undefined' || !operatorId) return { ...emptyLegacyPurchaseDraft };
  try {
    return normalizeLegacyPurchaseDraft(JSON.parse(window.localStorage.getItem(legacyPurchaseDraftKey(operatorId)) || 'null'));
  } catch {
    return { ...emptyLegacyPurchaseDraft };
  }
};
const clearLegacyPurchaseDraft = (operatorId: string) => {
  if (typeof window === 'undefined' || !operatorId) return;
  try {
    window.localStorage.removeItem(legacyPurchaseDraftKey(operatorId));
  } catch {
    // Ignore storage errors (private mode, quota) — the leftover key is harmless.
  }
};

const draftStatusLabel: Record<PurchaseDraftStatus, string> = {
  draft: 'Draft',
  pending_review: 'Awaiting review',
  finalized: 'Finalized',
  cancelled: 'Cancelled',
};
const draftStatusClass: Record<PurchaseDraftStatus, string> = {
  draft: 'bg-gray-100 text-gray-600',
  pending_review: 'bg-amber-100 text-amber-800',
  finalized: 'bg-emerald-100 text-emerald-800',
  cancelled: 'bg-red-100 text-red-700',
};
const draftStatusOf = (value: unknown): PurchaseDraftStatus => (['draft', 'pending_review', 'finalized', 'cancelled'].includes(value as string) ? value as PurchaseDraftStatus : 'draft');
const purchaseDraftItemsTotal = (items: PurchaseLine[]) => items.reduce((sum, item) => sum + Number(item.unitCost) * Math.max(0, Math.floor(Number(item.quantity) || 0)), 0);
const PURCHASE_STEPS = [
  { step: 1, label: 'Add stock', hint: 'Pick a product, set the unit cost, and enter the quantities received.' },
  { step: 2, label: 'Review lines', hint: 'Check quantities and costs, or remove a line before continuing.' },
  { step: 3, label: 'Receipt details', hint: 'Choose the vendor, add a reference, then save, submit, or finalize.' },
] as const;

export const AdminOperations: React.FC<AdminOperationsProps> = ({ products, locations, operatorId, operatorName, isManager, canSell = false, canApproveOrders = false, canSplitOrders = false, activeTab, onInventoryChanged, onPurchaseCostsChange }) => {
  const [orders, setOrders] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [returnRows, setReturnRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [paymentDetails, setPaymentDetails] = useState<StorePaymentSettings>(emptyPaymentSettings);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [editingPaymentAccount, setEditingPaymentAccount] = useState<BankAccount | null>(null);
  const [paymentForm, setPaymentForm] = useState({ bankName: '', accountName: '', accountNumber: '' });
  const [customerName, setCustomerName] = useState(DEFAULT_CUSTOMER_NAME);
  const [posLocationId, setPosLocationId] = useState('');
  const [posInventory, setPosInventory] = useState<Record<string, Record<string, number>>>({});
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [manualLines, setManualLines] = useState<SaleLineInput[]>([]);
  const [posSearch, setPosSearch] = useState('');
  const [posCategory, setPosCategory] = useState('all');
  const [posProduct, setPosProduct] = useState<Product | null>(null);
  const [posVariantId, setPosVariantId] = useState('');
  const [posQuantity, setPosQuantity] = useState('1');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<'attendant' | 'manager' | 'customer'>('attendant');
  const [staffCanSell, setStaffCanSell] = useState(false);
  const [staffCanApproveOrders, setStaffCanApproveOrders] = useState(true);
  const [staffCanSplitOrders, setStaffCanSplitOrders] = useState(false);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorDialogOpen, setVendorDialogOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState<Vendor | null>(null);
  const [vendorForm, setVendorForm] = useState(emptyVendorForm);
  const [purchaseRows, setPurchaseRows] = useState<any[]>([]);
  const [purchaseDrafts, setPurchaseDrafts] = useState<PurchaseDraftDoc[]>([]);
  const [activePurchaseDraftId, setActivePurchaseDraftId] = useState<string | null>(null);
  const [draftStatusFilter, setDraftStatusFilter] = useState<'active' | 'all' | PurchaseDraftStatus>('active');
  const [purchaseViewTab, setPurchaseViewTab] = useState<'drafts' | 'editor' | 'history'>('drafts');
  const [purchaseDraftSearch, setPurchaseDraftSearch] = useState('');
  const [draftLimit, setDraftLimit] = useState(6);
  const [purchaseHistorySearch, setPurchaseHistorySearch] = useState('');
  const [purchaseHistoryStatus, setPurchaseHistoryStatus] = useState<'all' | 'received' | 'reversed'>('all');
  const [historyLimit, setHistoryLimit] = useState(6);
  const [newDraftDialogOpen, setNewDraftDialogOpen] = useState(false);
  const [newDraftVendorId, setNewDraftVendorId] = useState('');
  const [newDraftLocationId, setNewDraftLocationId] = useState('');
  const [purchaseLocationId, setPurchaseLocationId] = useState('');
  const [purchaseProductId, setPurchaseProductId] = useState('');
  const [purchaseProductSearch, setPurchaseProductSearch] = useState('');
  const [purchasePickerOpen, setPurchasePickerOpen] = useState(false);
  const [purchaseQuantities, setPurchaseQuantities] = useState<Record<string, string>>({});
  const [purchaseUnitCost, setPurchaseUnitCost] = useState('');
  const [purchaseLines, setPurchaseLines] = useState<PurchaseLine[]>([]);
  const [purchaseVendorId, setPurchaseVendorId] = useState('');
  const [purchaseReference, setPurchaseReference] = useState('');
  const [purchaseNotes, setPurchaseNotes] = useState('');
  const [purchaseStep, setPurchaseStep] = useState<1 | 2 | 3>(1);
  const draftSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestDraftInputRef = useRef<{ draftId: string; input: PurchaseDraftInput } | null>(null);
  const legacyDraftMigrationStartedRef = useRef<string | null>(null);
  const [editingPurchase, setEditingPurchase] = useState<any | null>(null);
  const [purchaseEditDraft, setPurchaseEditDraft] = useState<{ locationId: string; vendorId: string; reference: string; notes: string; items: PurchaseLine[] } | null>(null);
  const [recordDialog, setRecordDialog] = useState<{ kind: 'order' | 'sale' | 'purchase'; record: any } | null>(null);
  const [editingPendingOrder, setEditingPendingOrder] = useState<any | null>(null);
  const [orderEditQuantities, setOrderEditQuantities] = useState<number[]>([]);
  const [splitOrder, setSplitOrder] = useState<any | null>(null);
  const [splitAllocations, setSplitAllocations] = useState<StockAllocationInput[]>([]);
  const [splitInventory, setSplitInventory] = useState<Record<string, Record<string, number>>>({});
  const [datePreset, setDatePreset] = useState<SalesDatePreset>('today');
  const [customDateFrom, setCustomDateFrom] = useState(() => dateInputValue(new Date()));
  const [customDateTo, setCustomDateTo] = useState(() => dateInputValue(new Date()));
  const [staffRows, setStaffRows] = useState<any[]>([]);
  const [returnSaleRecord, setReturnSaleRecord] = useState<any | null>(null);
  const [returnQuantities, setReturnQuantities] = useState<string[]>([]);
  const [returnReason, setReturnReason] = useState('');
  const [priceAdjustmentMode, setPriceAdjustmentMode] = useState<'none' | 'discount' | 'surcharge'>('none');
  const [priceAdjustmentType, setPriceAdjustmentType] = useState<'amount' | 'percent'>('amount');
  const [priceAdjustmentValue, setPriceAdjustmentValue] = useState('');
  const [priceAdjustmentReason, setPriceAdjustmentReason] = useState('');
  const [reportSearch, setReportSearch] = useState('');
  const [reportSource, setReportSource] = useState<'all' | 'manual' | 'online_order'>('all');
  const [reportCategory, setReportCategory] = useState('all');

  const bankAccounts = useMemo(() => normalizeBankAccounts(paymentDetails), [paymentDetails]);
  const activeLocations = useMemo(() => locations.filter((location) => location.status !== 'inactive'), [locations]);
  const defaultLocationId = useMemo(() => activeLocations.find((location) => location.isDefault)?.id || activeLocations[0]?.id || '', [activeLocations]);
  const locationNameFor = (locationId: string) => locations.find((location) => location.id === locationId)?.name || locationId || 'Unassigned';
  const stockForVariant = (productId: string, variantId: string | null | undefined) => Math.max(0, Number(posInventory[productId]?.[variantId || ''] ?? 0));
  const posCategories = useMemo(() => {
    const unique = new Map<string, string>();
    for (const product of products) {
      if (product.status === 'inactive') continue;
      const name = String(product.category || '').trim();
      if (name && !unique.has(normalizeCategoryName(name))) unique.set(normalizeCategoryName(name), name);
    }
    return [...unique.values()].sort((left, right) => left.localeCompare(right));
  }, [products]);
  const manualTotal = manualLines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const adjustmentValue = Math.max(0, Number(priceAdjustmentValue) || 0);
  const adjustmentMagnitude = priceAdjustmentType === 'percent'
    ? manualTotal * Math.max(0, Math.min(100, adjustmentValue)) / 100
    : adjustmentValue;
  const priceAdjustment = priceAdjustmentMode === 'discount' ? -Math.min(manualTotal, adjustmentMagnitude)
    : priceAdjustmentMode === 'surcharge' ? adjustmentMagnitude : 0;
  const manualNetTotal = Math.max(0, manualTotal + priceAdjustment);
  const purchaseProduct = products.find((product) => product.id === purchaseProductId);
  const matchingPurchaseProducts = products
    .filter((product) => `${product.name} ${product.category || ''}`.toLocaleLowerCase().includes(purchaseProductSearch.trim().toLocaleLowerCase()))
    .sort((left, right) => purchaseProductSearch.trim()
      ? left.name.localeCompare(right.name)
      : dateValue(right.createdAt).getTime() - dateValue(left.createdAt).getTime())
    .slice(0, 24);
  const purchaseTotalCost = purchaseLines.reduce((sum, line) => sum + line.unitCost * line.quantity, 0);
  const latestPurchaseCosts = useMemo(() => latestUnitCostByProduct(purchaseRows), [purchaseRows]);
  const purchaseUnitCount = purchaseLines.reduce((sum, line) => sum + line.quantity, 0);
  const purchaseLinesValid = purchaseLines.length > 0 && purchaseLines.every((line) => (
    Math.floor(Number(line.quantity) || 0) >= 1
    && Number.isFinite(Number(line.unitCost))
    && Number(line.unitCost) >= 0
  ));
  const purchaseActiveStep = purchaseLines.length === 0 ? 1 : purchaseStep;
  const activePurchaseDraft = purchaseDrafts.find((draft) => draft.id === activePurchaseDraftId) || null;
  const activeDraftEditable = !activePurchaseDraft || activePurchaseDraft.status === 'draft' || activePurchaseDraft.status === 'pending_review';
  const activeDraftCount = purchaseDrafts.filter((draft) => ['draft', 'pending_review'].includes(draftStatusOf(draft.status))).length;
  const pendingReviewCount = purchaseDrafts.filter((draft) => draftStatusOf(draft.status) === 'pending_review').length;
  const receivedPurchaseCount = purchaseRows.filter((purchase) => purchase.status !== 'reversed').length;
  const receivedPurchaseTotal = purchaseRows.reduce((sum, purchase) => purchase.status === 'reversed' ? sum : sum + Number(purchase.totalCost || 0), 0);
  const visiblePurchaseDrafts = useMemo(() => {
    const term = purchaseDraftSearch.trim().toLocaleLowerCase();
    return [...purchaseDrafts]
      .sort((left, right) => dateValue(right.updatedAt || right.createdAt).getTime() - dateValue(left.updatedAt || left.createdAt).getTime())
      .filter((draft) => {
        const status = draftStatusOf(draft.status);
        const matchesStatus = draftStatusFilter === 'all'
          || (draftStatusFilter === 'active' ? ['draft', 'pending_review'].includes(status) : status === draftStatusFilter);
        if (!matchesStatus) return false;
        if (!term) return true;
        return [draft.vendorName, draft.reference, draft.createdByName, draft.createdBy, ...(draft.items || []).map((item) => item.productName)]
          .filter(Boolean).join(' ').toLocaleLowerCase().includes(term);
      });
  }, [purchaseDrafts, draftStatusFilter, purchaseDraftSearch]);
  const pagedPurchaseDrafts = visiblePurchaseDrafts.slice(0, draftLimit);
  const orderEditTotal = editingPendingOrder
    ? (editingPendingOrder.items || []).reduce((sum: number, item: any, index: number) => sum + Number(item.price || 0) * (orderEditQuantities[index] || 0), 0)
    : 0;
  const editOrderWasPaid = !!editingPendingOrder && ['confirmed', 'refund_due', 'partially_refunded'].includes(editingPendingOrder.paymentStatus);
  const orderEditRefundPreview = editOrderWasPaid
    ? Math.max(0, Number(editingPendingOrder.originalTotal ?? editingPendingOrder.total) - orderEditTotal - Number(editingPendingOrder.refundPaid || 0))
    : 0;
  const recentPurchases = [...purchaseRows].sort((a, b) => dateValue(b.receivedAt).getTime() - dateValue(a.receivedAt).getTime());
  const pendingOrders = orders
    .filter((order) => order.status === 'pending')
    .sort((a, b) => dateValue(b.createdAt).getTime() - dateValue(a.createdAt).getTime());
  const recentSales = useMemo(
    () => sales.map((sale) => {
      const costTotal = historicalSaleCost(sale, purchaseRows);
      return { ...sale, costTotal, margin: costTotal == null ? sale.margin : Number(sale.total || 0) - costTotal };
    }).sort((a, b) => dateValue(b.createdAt).getTime() - dateValue(a.createdAt).getTime()),
    [sales, purchaseRows],
  );
  const selectedDateRange = useMemo(() => dateRangeFor(datePreset, customDateFrom, customDateTo), [datePreset, customDateFrom, customDateTo]);
  const matchesSelectedDateRange = (value: any) => {
    const date = dateValue(value);
    return (!selectedDateRange.from || date >= selectedDateRange.from) && (!selectedDateRange.to || date <= selectedDateRange.to);
  };
  const staffNameFor = (id?: string, name?: string) => name
    || staffRows.find((staff) => staff.id === id)?.displayName
    || staffRows.find((staff) => staff.id === id)?.email
    || (id ? 'Staff account' : 'Not recorded');
  const filteredPurchaseHistory = recentPurchases.filter((purchase) => {
    const reversed = purchase.status === 'reversed';
    if (purchaseHistoryStatus === 'received' && reversed) return false;
    if (purchaseHistoryStatus === 'reversed' && !reversed) return false;
    const term = purchaseHistorySearch.trim().toLocaleLowerCase();
    if (!term) return true;
    return [purchase.vendorName, purchase.supplier, purchase.reference, purchase.receivedByName, purchase.receivedBy]
      .filter(Boolean).join(' ').toLocaleLowerCase().includes(term);
  });
  const pagedPurchaseHistory = filteredPurchaseHistory.slice(0, historyLimit);
  const filteredReturns = returnRows.filter((entry) => matchesSelectedDateRange(entry.createdAt))
    .sort((left, right) => dateValue(right.createdAt).getTime() - dateValue(left.createdAt).getTime());
  const filteredSales = useMemo(() => recentSales.filter((sale) => {
    const date = dateValue(sale.createdAt);
    return (!selectedDateRange.from || date >= selectedDateRange.from) && (!selectedDateRange.to || date <= selectedDateRange.to);
  }), [recentSales, selectedDateRange]);
  const completedSales = recentSales.filter((sale) => ['completed', 'partially_returned'].includes(sale.status));
  const dashboardSales = completedSales.filter((sale) => matchesSelectedDateRange(sale.createdAt));
  const dashboardRevenue = dashboardSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0);
  const dashboardCost = dashboardSales.reduce((sum, sale) => sum + Number(sale.costTotal || 0), 0);
  const dashboardGrossProfit = dashboardSales.reduce((sum, sale) => sum + Number(sale.margin ?? (Number(sale.total || 0) - Number(sale.costTotal || 0))), 0);
  const dashboardDiscounts = dashboardSales.reduce((sum, sale) => sum + Number(sale.discountTotal || 0), 0);
  const dashboardSurcharges = dashboardSales.reduce((sum, sale) => sum + Number(sale.surchargeTotal || 0), 0);
  const tenderBreakdown = useMemo(() => {
    const breakdown = new Map<string, { total: number; count: number }>();
    for (const sale of dashboardSales) {
      const key = describeTender(sale.paymentMethod, findBankAccount(bankAccounts, sale.paymentAccountId));
      const entry = breakdown.get(key) || { total: 0, count: 0 };
      entry.total += Number(sale.total || 0);
      entry.count += 1;
      breakdown.set(key, entry);
    }
    return [...breakdown.entries()].sort((left, right) => right[1].total - left[1].total);
  }, [dashboardSales, bankAccounts]);
  const inventoryValuation = useMemo(() => {
    const newestFirst = [...purchaseRows].sort((left, right) => dateValue(right.receivedAt).getTime() - dateValue(left.receivedAt).getTime());
    const skuCosts = new Map<string, number>();
    for (const purchase of newestFirst) {
      for (const line of purchase.items || []) {
        const key = line.variantId ? `${line.productId}:${line.variantId}` : '';
        const cost = Number(line.unitCost);
        if (key && !skuCosts.has(key) && Number.isFinite(cost) && cost >= 0) skuCosts.set(key, cost);
      }
    }
    const productCosts = latestUnitCostByProduct(purchaseRows);
    let costValue = 0;
    let retailValue = 0;
    let unitsWithoutCost = 0;
    for (const product of products) {
      const variants = product.variants || [];
      const lines = variants.length ? variants : [{ id: '', stock: product.stock, costPrice: product.costPrice, priceModifier: 0 }];
      for (const line of lines) {
        const quantity = Math.max(0, Number(line.stock) || 0);
        if (!quantity) continue;
        const unitPrice = Math.max(0, Number(product.price));
        retailValue += quantity * unitPrice;
        const recordedCost = line.costPrice ?? skuCosts.get(`${product.id}:${line.id}`) ?? product.costPrice ?? productCosts[product.id];
        if (recordedCost == null || !Number.isFinite(Number(recordedCost))) unitsWithoutCost += quantity;
        else costValue += quantity * Number(recordedCost);
      }
    }
    return { costValue, retailValue, unitsWithoutCost };
  }, [products, purchaseRows]);
  const saleSourceById = useMemo(() => {
    const map = new Map<string, string>();
    for (const sale of sales) map.set(sale.id, sale.source || 'manual');
    return map;
  }, [sales]);
  const itemSalesReport = useMemo(() => {
    const rows = new Map<string, SalesByItemRow>();
    const reportSales = filteredSales.filter((sale) => reportSource === 'all' || (sale.source || 'manual') === reportSource);
    const blankRow = (productId: string, item: any): SalesByItemRow => {
      const product = products.find((entry) => entry.id === productId);
      return {
        productId,
        name: product?.name || item?.name || 'Unnamed product',
        category: product?.category || '',
        imageUrl: product?.imageUrl || item?.imageUrl || '',
        saleCount: 0,
        variants: [],
        unitsSold: 0,
        unitsReturned: 0,
        lastSoldAt: 0,
      };
    };
    const getRow = (productId: string, item: any) => {
      if (!rows.has(productId)) rows.set(productId, blankRow(productId, item));
      return rows.get(productId)!;
    };

    for (const sale of reportSales) {
      const countedProducts = new Set<string>();
      for (const item of sale.items || []) {
        const productId = String(item.productId || '');
        if (!productId) continue;
        const quantity = Math.max(0, Number(item.quantity) || 0);
        if (quantity <= 0) continue;
        const row = getRow(productId, item);
        row.unitsSold += quantity;
        if (item.variantId) {
          const variantId = String(item.variantId);
          const label = String(item.variantLabel || getVariantLabel({ id: variantId, attributes: item.variantAttributes || {}, stock: 0 }));
          const variant = row.variants.find((entry) => entry.id === variantId);
          if (variant) variant.units += quantity;
          else row.variants.push({ id: variantId, label, units: quantity });
        }
        if (!countedProducts.has(productId)) {
          row.saleCount += 1;
          countedProducts.add(productId);
        }
        row.lastSoldAt = Math.max(row.lastSoldAt, dateValue(sale.createdAt).getTime());
      }
    }

    const from = selectedDateRange.from;
    const to = selectedDateRange.to;
    for (const entry of returnRows) {
      const returnDate = dateValue(entry.createdAt);
      if (from && returnDate < from) continue;
      if (to && returnDate > to) continue;
      const source = saleSourceById.get(String(entry.saleId || ''));
      const matchesChannel = reportSource === 'all' || (source || 'manual') === reportSource;
      if (!matchesChannel) continue;
      for (const line of Array.isArray(entry.items) ? entry.items : []) {
        const productId = String(line.productId || '');
        if (!productId) continue;
        const quantity = Math.max(0, Number(line.quantity) || 0);
        if (quantity <= 0) continue;
        const row = getRow(productId, line);
        row.unitsReturned += quantity;
      }
    }

    return [...rows.values()].sort((left, right) => right.unitsSold - left.unitsSold || left.name.localeCompare(right.name));
  }, [filteredSales, products, returnRows, reportSource, saleSourceById, selectedDateRange]);
  const reportCategories = useMemo(
    () => [...new Set(itemSalesReport.map((row) => row.category).filter(Boolean))].sort((left, right) => left.localeCompare(right)),
    [itemSalesReport],
  );
  const reportRows = useMemo(() => {
    const needle = reportSearch.trim().toLowerCase();
    return itemSalesReport.filter((row) => {
      if (reportCategory !== 'all' && row.category !== reportCategory) return false;
      if (!needle) return true;
      return `${row.name} ${row.category}`.toLowerCase().includes(needle);
    });
  }, [itemSalesReport, reportSearch, reportCategory]);
  const vendorStats = useMemo(() => {
    const stats = new Map<string, { totalCost: number; receipts: number; units: number; lastReceivedAt: any }>();
    const byName = new Map<string, string>();
    for (const vendor of vendors) byName.set(String(vendor.name || '').trim().toLowerCase(), vendor.id);
    for (const purchase of purchaseRows.filter((entry) => entry.status !== 'reversed')) {
      const vendorId = purchase.vendorId || byName.get(String(purchase.vendorName || purchase.supplier || '').trim().toLowerCase());
      if (!vendorId) continue;
      const entry = stats.get(vendorId) || { totalCost: 0, receipts: 0, units: 0, lastReceivedAt: null };
      entry.totalCost += Number(purchase.totalCost || 0);
      entry.receipts += 1;
      entry.units += (purchase.items || []).reduce((sum: number, item: any) => sum + (Number(item.quantity) || 0), 0);
      if (!entry.lastReceivedAt || dateValue(purchase.receivedAt) > dateValue(entry.lastReceivedAt)) entry.lastReceivedAt = purchase.receivedAt;
      stats.set(vendorId, entry);
    }
    return stats;
  }, [purchaseRows, vendors]);

  const loadOperations = async () => {
    const orderSnapshot = await getDocs(collection(db, 'orders'));
    setOrders(orderSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));

    // Attendants need the bank list to run the POS, and store settings are
    // readable by any signed-in account.
    const settingsSnapshot = await getDoc(doc(db, 'storeSettings', 'payment'));
    const loadedPaymentDetails = settingsSnapshot.exists()
      ? { ...emptyPaymentSettings, ...settingsSnapshot.data() } as StorePaymentSettings
      : emptyPaymentSettings;
    setPaymentDetails(loadedPaymentDetails);

    if (isManager) {
      const [salesSnapshot, purchasesSnapshot, vendorsSnapshot, returnsSnapshot, draftsSnapshot] = await Promise.all([
        getDocs(collection(db, 'sales')),
        getDocs(collection(db, 'purchases')),
        getDocs(collection(db, 'vendors')),
        getDocs(collection(db, 'saleReturns')),
        getDocs(collection(db, 'purchaseDrafts')),
      ]);
      setSales(salesSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      setPurchaseRows(purchasesSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      setVendors(vendorsSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as Vendor)));
      setReturnRows(returnsSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      setPurchaseDrafts(draftsSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as PurchaseDraftDoc)));
      const staffSnapshot = await getDocs(collection(db, 'staff'));
      setStaffRows(staffSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
    } else {
      setSales([]);
      setPurchaseRows([]);
      setVendors([]);
      setReturnRows([]);
      setPurchaseDrafts([]);
      setStaffRows([]);
    }
  };

  const reportLoadError = (error: unknown) => {
    console.error('Failed to load sales operations:', error);
    if (isOfflineError(error)) {
      toast.error('You appear to be offline. Check your connection and try again.');
      return;
    }
    toast.error('Could not load order and sales records. Check Firestore permissions.');
  };

  const refresh = async () => {
    setLoading(true);
    try {
      await loadOperations();
    } catch (error) {
      if (!isOfflineError(error)) {
        reportLoadError(error);
        return;
      }
      try {
        await enableNetwork(db);
        await loadOperations();
      } catch (retryError) {
        reportLoadError(retryError);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, [isManager]);

  useEffect(() => {
    onPurchaseCostsChange?.(latestPurchaseCosts);
  }, [latestPurchaseCosts, onPurchaseCostsChange]);

  useEffect(() => {
    if (purchaseLines.length === 0 && purchaseStep !== 1) setPurchaseStep(1);
  }, [purchaseLines.length, purchaseStep]);

  useEffect(() => {
    setPurchaseViewTab((current) => activePurchaseDraftId ? 'editor' : current === 'editor' ? 'drafts' : current);
  }, [activePurchaseDraftId]);

  const resetPurchaseEditor = useCallback(() => {
    setPurchaseLines([]);
    setPurchaseVendorId('');
    setPurchaseReference('');
    setPurchaseNotes('');
    setPurchaseProductId('');
    setPurchaseProductSearch('');
    setPurchaseQuantities({});
    setPurchaseUnitCost('');
    setPurchaseStep(1);
    setPurchasePickerOpen(false);
    latestDraftInputRef.current = null;
  }, []);

  const loadDraftIntoEditor = useCallback((draft: PurchaseDraftDoc) => {
    setActivePurchaseDraftId(draft.id);
    setPurchaseLocationId(draft.locationId || defaultLocationId);
    setPurchaseLines(draft.items || []);
    setPurchaseVendorId(draft.vendorId || '');
    setPurchaseReference(draft.reference || '');
    setPurchaseNotes(draft.notes || '');
    setPurchaseProductId('');
    setPurchaseProductSearch('');
    setPurchaseQuantities({});
    setPurchaseUnitCost('');
    setPurchasePickerOpen(false);
    setPurchaseStep((draft.items || []).length > 0 ? 2 : 1);
    latestDraftInputRef.current = null;
  }, [defaultLocationId]);

  // Live view of every manager's drafts so a handoff appears without a reload.
  useEffect(() => {
    if (!isManager) {
      setPurchaseDrafts([]);
      return;
    }
    const unsubscribe = onSnapshot(collection(db, 'purchaseDrafts'), (snapshot) => {
      setPurchaseDrafts(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as PurchaseDraftDoc)));
    }, (error) => {
      console.warn('Could not load purchase drafts:', error);
    });
    return unsubscribe;
  }, [isManager]);

  // Import the one legacy scratchpad draft saved by the previous single-draft
  // workflow, then mark the migration done so it only runs once per operator.
  useEffect(() => {
    if (!isManager || !operatorId || loading || typeof window === 'undefined') return;
    if (legacyDraftMigrationStartedRef.current === operatorId) return;
    if (window.localStorage.getItem(legacyDraftMigrationKey(operatorId))) return;
    legacyDraftMigrationStartedRef.current = operatorId;
    let cancelled = false;
    const migrate = async () => {
      try {
        let legacy = readLegacyPurchaseDraft(operatorId);
        const legacyDocRef = doc(db, 'purchaseDrafts', operatorId);
        const legacyDoc = await getDoc(legacyDocRef);
        if (legacyDoc.exists()) {
          const cloudDraft = normalizeLegacyPurchaseDraft(legacyDoc.data());
          if ((cloudDraft.updatedAt || 0) >= (legacy.updatedAt || 0) && (cloudDraft.lines.length || cloudDraft.vendorId || cloudDraft.reference || cloudDraft.notes)) {
            legacy = cloudDraft;
          }
        }
        const hasContent = legacy.lines.length > 0 || !!legacy.vendorId || !!legacy.reference.trim() || !!legacy.notes.trim();
        if (!cancelled && hasContent) {
          const vendor = vendors.find((entry) => entry.id === legacy.vendorId);
          const vendorName = vendor?.name || 'Vendor not recorded';
          const draftId = await createPurchaseDraft(legacy.vendorId || '', vendorName, defaultLocationId, operatorId, operatorName);
          await savePurchaseDraft(draftId, {
            locationId: defaultLocationId,
            vendorId: legacy.vendorId,
            vendorName,
            reference: legacy.reference,
            notes: legacy.notes,
            items: legacy.lines,
          }, operatorId, operatorName);
          toast.info('Imported your saved purchase draft.');
        }
        if (legacyDoc.exists()) {
          try { await deleteDoc(legacyDocRef); } catch (error) { console.warn('Could not remove the legacy draft:', error); }
        }
        clearLegacyPurchaseDraft(operatorId);
        window.localStorage.setItem(legacyDraftMigrationKey(operatorId), '1');
      } catch (error) {
        console.warn('Could not migrate the saved purchase draft:', error);
      }
    };
    void migrate();
    return () => { cancelled = true; };
  }, [isManager, operatorId, operatorName, loading, vendors, defaultLocationId]);

  // Autosave the open draft. A single debounced write keeps the shared draft in
  // sync without spamming Firestore while the operator types.
  useEffect(() => {
    if (!isManager || !operatorId || !activePurchaseDraftId || !activeDraftEditable) return;
    const vendor = vendors.find((entry) => entry.id === purchaseVendorId);
    const input: PurchaseDraftInput = {
      locationId: purchaseLocationId,
      vendorId: purchaseVendorId,
      vendorName: vendor?.name || activePurchaseDraft?.vendorName || '',
      reference: purchaseReference,
      notes: purchaseNotes,
      items: purchaseLines,
    };
    latestDraftInputRef.current = { draftId: activePurchaseDraftId, input };
    if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current);
    draftSaveTimer.current = setTimeout(() => {
      void savePurchaseDraft(activePurchaseDraftId, input, operatorId, operatorName)
        .catch((error) => console.warn('Could not save the purchase draft:', error));
    }, 700);
    return () => { if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current); };
  }, [isManager, operatorId, operatorName, activePurchaseDraftId, activeDraftEditable, activePurchaseDraft?.vendorName, purchaseLocationId, purchaseVendorId, purchaseReference, purchaseNotes, purchaseLines, vendors]);

  // Flush any pending edit when the operator leaves or switches account.
  useEffect(() => {
    return () => {
      if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current);
      const pending = latestDraftInputRef.current;
      if (pending) {
        void savePurchaseDraft(pending.draftId, pending.input, operatorId, operatorName).catch(() => {});
      }
    };
  }, [operatorId, operatorName]);

  useEffect(() => {
    if (!paymentDetails.enabledPaymentMethods.includes(paymentMethod) && paymentDetails.enabledPaymentMethods.length > 0) {
      setPaymentMethod(paymentDetails.enabledPaymentMethods[0]);
    }
  }, [paymentDetails.enabledPaymentMethods, paymentMethod]);

  useEffect(() => {
    const usable = enabledBankAccounts(bankAccounts);
    if (paymentMethod === 'bank_transfer' && !usable.some((account) => account.id === paymentAccountId)) {
      setPaymentAccountId(usable[0]?.id || '');
    }
  }, [bankAccounts, paymentMethod, paymentAccountId]);

  useEffect(() => {
    if (!posLocationId && defaultLocationId) setPosLocationId(defaultLocationId);
    if (!purchaseLocationId && defaultLocationId) setPurchaseLocationId(defaultLocationId);
    if (!newDraftLocationId && defaultLocationId) setNewDraftLocationId(defaultLocationId);
  }, [defaultLocationId, posLocationId, purchaseLocationId, newDraftLocationId]);

  useEffect(() => {
    if (!posLocationId) {
      setPosInventory({});
      return;
    }
    const unsubscribe = onSnapshot(collection(db, 'locations', posLocationId, 'inventory'), (snapshot) => {
      const next: Record<string, Record<string, number>> = {};
      for (const entry of snapshot.docs) {
        next[entry.id] = locationVariantStock(entry.data());
      }
      setPosInventory(next);
    }, (error) => {
      console.warn('Could not load location stock:', error);
    });
    return unsubscribe;
  }, [posLocationId]);

  const persistBankAccounts = async (nextAccounts: BankAccount[], successMessage: string) => {
    const primary = nextAccounts[0];
    const nextDetails = {
      ...paymentDetails,
      bankAccounts: nextAccounts,
      bankName: primary?.bankName || '',
      accountName: primary?.accountName || '',
      accountNumber: primary?.accountNumber || '',
    };
    setBusy(true);
    try {
      await setDoc(doc(db, 'storeSettings', 'payment'), nextDetails, { merge: true });
      setPaymentDetails(nextDetails);
      toast.success(successMessage);
    } catch (error) {
      console.error('Failed to save payment accounts:', error);
      toast.error(error instanceof Error ? error.message : 'Could not save payment accounts.');
    } finally {
      setBusy(false);
    }
  };

  const openPaymentAccountDialog = (account: BankAccount | null) => {
    setEditingPaymentAccount(account);
    setPaymentForm(account
      ? { bankName: account.bankName || '', accountName: account.accountName || '', accountNumber: account.accountNumber || '' }
      : { bankName: '', accountName: '', accountNumber: '' });
    setPaymentDialogOpen(true);
  };

  const savePaymentAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    const bankName = paymentForm.bankName.trim();
    const accountName = paymentForm.accountName.trim();
    const accountNumber = paymentForm.accountNumber.trim();
    if (!bankName || !accountName || !accountNumber) {
      toast.error('Enter the bank name, account name, and account number.');
      return;
    }
    const nextAccounts = editingPaymentAccount
      ? bankAccounts.map((account) => account.id === editingPaymentAccount.id ? { ...account, bankName, accountName, accountNumber } : account)
      : [...bankAccounts, { id: newBankAccountId(), bankName, accountName, accountNumber, enabled: true }];
    await persistBankAccounts(nextAccounts, editingPaymentAccount ? 'Payment account updated.' : 'Payment account added.');
    setPaymentDialogOpen(false);
  };

  const togglePaymentAccount = async (account: BankAccount) => {
    if (account.enabled && enabledBankAccounts(bankAccounts).length <= 1) {
      toast.error('Keep at least one payment account enabled.');
      return;
    }
    await persistBankAccounts(
      bankAccounts.map((entry) => entry.id === account.id ? { ...entry, enabled: !entry.enabled } : entry),
      account.enabled ? 'Payment account disabled.' : 'Payment account enabled.',
    );
  };

  const deletePaymentAccount = async (account: BankAccount) => {
    if (!window.confirm(`Delete ${account.bankName || 'this account'}${account.accountNumber ? ` (${account.accountNumber})` : ''}? Past sales and orders keep their recorded payment account.`)) return;
    if (account.enabled && enabledBankAccounts(bankAccounts).length <= 1) {
      toast.error('Enable another payment account before deleting this one.');
      return;
    }
    await persistBankAccounts(bankAccounts.filter((entry) => entry.id !== account.id), 'Payment account deleted.');
  };

  const savePaymentMethods = async (enabledPaymentMethods: PaymentMethod[]) => {
    const nextDetails = { ...paymentDetails, enabledPaymentMethods };
    setPaymentDetails(nextDetails);
    try {
      await setDoc(doc(db, 'storeSettings', 'payment'), nextDetails, { merge: true });
      toast.success('Available payment methods updated.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update payment methods.');
    }
  };

  const assignStaffRole = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const assignRole = httpsCallable(functions, 'setStaffRole');
      await assignRole({
        email: staffEmail,
        role: staffRole,
        canSell: staffRole !== 'customer' && staffCanSell,
        canApproveOrders: staffRole !== 'customer' && staffCanApproveOrders,
        canSplitOrders: staffRole !== 'customer' && staffCanSplitOrders,
      });
      await refresh();
      setStaffEmail('');
    setStaffCanSell(false);
    setStaffCanApproveOrders(true);
    setStaffCanSplitOrders(false);
      toast.success(`Role updated for ${staffEmail}. They may need to sign in again.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this account role.');
    } finally {
      setBusy(false);
    }
  };

  const revokeStaff = async (staff: any) => {
    if (!staff.email || !window.confirm(`Revoke staff access for ${staff.email}?`)) return;
    setBusy(true);
    try {
      await httpsCallable(functions, 'setStaffRole')({ email: staff.email, role: 'customer', canSell: false });
      await refresh();
      toast.success(`Staff access revoked for ${staff.email}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not revoke staff access.');
    } finally {
      setBusy(false);
    }
  };

  const exportSales = () => {
    const columns = ['saleId', 'date', 'customer', 'source', 'recordedBy', 'lastReturnedBy', 'payment', 'bank', 'subtotal', 'discount', 'surcharge', 'adjustmentReason', 'netTotal', 'cost', 'grossProfit', 'status'];
    const rows = filteredSales.map((sale) => [sale.id, dateValue(sale.createdAt).toISOString(), sale.customerName || '', sale.source || '', staffNameFor(sale.completedBy, sale.completedByName), staffNameFor(sale.lastReturnedBy, sale.lastReturnedByName), sale.paymentMethod || '', sale.paymentAccountName || '', sale.subtotal ?? sale.total ?? 0, sale.discountTotal ?? 0, sale.surchargeTotal ?? 0, sale.adjustmentReason || '', sale.total || 0, sale.costTotal ?? '', sale.margin ?? '', sale.status || '']);
    const csv = [columns, ...rows].map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `sales-history-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const exportItemReport = () => {
    const columns = ['productId', 'product', 'category', 'unitsSold', 'unitsReturned', 'netUnits', 'salesCount', 'lastSoldAt'];
    const rows = reportRows.map((row) => [
      row.productId,
      row.name,
      row.category,
      row.unitsSold,
      -row.unitsReturned,
      Math.max(0, row.unitsSold - row.unitsReturned),
      row.saleCount,
      row.lastSoldAt ? new Date(row.lastSoldAt).toISOString() : '',
    ]);
    const csv = [columns, ...rows].map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `sales-by-item-${dateInputValue(new Date())}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const openVendorDialog = (vendor: Vendor | null) => {
    setEditingVendor(vendor);
    setVendorForm(vendor
      ? { name: vendor.name || '', contactName: vendor.contactName || '', phone: vendor.phone || '', email: vendor.email || '', address: vendor.address || '', notes: vendor.notes || '' }
      : emptyVendorForm);
    setVendorDialogOpen(true);
  };

  const saveVendor = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = vendorForm.name.trim();
    if (!name) {
      toast.error('Enter the vendor name.');
      return;
    }
    setBusy(true);
    try {
      if (editingVendor) {
        await updateDoc(doc(db, 'vendors', editingVendor.id), { ...vendorForm, name, updatedAt: new Date() });
      } else {
        await addDoc(collection(db, 'vendors'), { ...vendorForm, name, status: 'active', createdAt: new Date() });
      }
      setVendorDialogOpen(false);
      await refresh();
      toast.success(editingVendor ? 'Vendor updated.' : 'Vendor added.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save this vendor.');
    } finally {
      setBusy(false);
    }
  };

  const toggleVendorStatus = async (vendor: Vendor) => {
    try {
      await updateDoc(doc(db, 'vendors', vendor.id), { status: vendor.status === 'inactive' ? 'active' : 'inactive' });
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this vendor.');
    }
  };

  const deleteVendor = async (vendor: Vendor) => {
    if (!window.confirm(`Delete ${vendor.name}? Past purchase receipts keep their recorded vendor.`)) return;
    try {
      await deleteDoc(doc(db, 'vendors', vendor.id));
      if (purchaseVendorId === vendor.id) setPurchaseVendorId('');
      await refresh();
      toast.success('Vendor removed.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete this vendor.');
    }
  };

  const addPurchaseLines = () => {
    if (!purchaseProduct) {
      toast.error('Choose a product first.');
      return;
    }
    if (!purchaseProduct.variants?.length) {
      toast.error('Configure variation lines before receiving stock for this item.');
      return;
    }
    const receivedVariants = purchaseProduct.variants.filter((variant) => Math.floor(Number(purchaseQuantities[variant.id]) || 0) > 0);
    if (receivedVariants.length === 0) {
      toast.error('Enter a quantity for at least one variation.');
      return;
    }
    const unitCost = Number(purchaseUnitCost);
    if (purchaseUnitCost.trim() === '' || !Number.isFinite(unitCost) || unitCost < 0) {
      toast.error('Enter a valid quantity and unit cost.');
      return;
    }

    setPurchaseLines((current) => [...current, ...receivedVariants.map((variant) => ({
      productId: purchaseProduct.id,
      productName: purchaseProduct.name,
      variantId: variant.id,
      variantLabel: getVariantLabel(variant, purchaseProduct.variationAttributes),
      variantAttributes: variant.attributes || {},
      quantity: Math.floor(Number(purchaseQuantities[variant.id]) || 0),
      unitCost,
    }))]);
    setPurchaseProductId('');
    setPurchaseProductSearch('');
    setPurchaseQuantities({});
    setPurchaseUnitCost('');
    setPurchasePickerOpen(false);
  };

  const updatePurchaseLine = (index: number, patch: Partial<PurchaseLine>) => {
    setPurchaseLines((current) => current.map((line, lineIndex) => (
      lineIndex === index ? { ...line, ...patch } : line
    )));
  };

  const draftInputFromEditor = (): PurchaseDraftInput | null => {
    const vendor = vendors.find((entry) => entry.id === purchaseVendorId);
    if (!purchaseLocationId) {
      toast.error('Choose the location receiving this purchase.');
      return null;
    }
    if (!vendor) {
      toast.error('Choose the vendor this purchase came from.');
      return null;
    }
    if (!purchaseLinesValid) {
      toast.error('Each line needs a quantity of at least 1 and a valid unit cost.');
      return null;
    }
    return { locationId: purchaseLocationId, vendorId: vendor.id, vendorName: vendor.name, reference: purchaseReference, notes: purchaseNotes, items: purchaseLines };
  };

  const startNewDraft = async () => {
    const vendor = vendors.find((entry) => entry.id === newDraftVendorId);
    if (!vendor) {
      toast.error('Choose a vendor for this draft.');
      return;
    }
    if (!newDraftLocationId && !defaultLocationId) {
      toast.error('Create a store location before starting a purchase draft.');
      return;
    }
    setBusy(true);
    try {
      const draftId = await createPurchaseDraft(vendor.id, vendor.name, newDraftLocationId || defaultLocationId, operatorId, operatorName);
      resetPurchaseEditor();
      setPurchaseLocationId(newDraftLocationId || defaultLocationId);
      setActivePurchaseDraftId(draftId);
      setPurchaseVendorId(vendor.id);
      setNewDraftDialogOpen(false);
      setNewDraftVendorId('');
      toast.success(`New draft started for ${vendor.name}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not start a new draft.');
    } finally {
      setBusy(false);
    }
  };

  const closeDraftEditor = () => {
    if (draftSaveTimer.current) {
      clearTimeout(draftSaveTimer.current);
      const pending = latestDraftInputRef.current;
      if (pending) void savePurchaseDraft(pending.draftId, pending.input, operatorId, operatorName).catch(() => {});
    }
    setActivePurchaseDraftId(null);
    resetPurchaseEditor();
  };

  const submitDraft = async (draft: PurchaseDraftDoc) => {
    setBusy(true);
    try {
      await submitPurchaseDraft(draft.id, operatorId, operatorName);
      toast.success('Draft submitted for review.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not submit this draft.');
    } finally {
      setBusy(false);
    }
  };

  const submitActiveDraft = async () => {
    if (!activePurchaseDraftId) return;
    const input = draftInputFromEditor();
    if (!input) return;
    setBusy(true);
    try {
      await savePurchaseDraft(activePurchaseDraftId, input, operatorId, operatorName);
      await submitPurchaseDraft(activePurchaseDraftId, operatorId, operatorName);
      toast.success('Draft submitted for review.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not submit this draft.');
    } finally {
      setBusy(false);
    }
  };

  const applyFinalizedDraft = async (purchaseId: string) => {
    if (activePurchaseDraftId) {
      setActivePurchaseDraftId(null);
      resetPurchaseEditor();
    }
    await refresh();
    await onInventoryChanged();
    toast.success(`Purchase ${purchaseId.slice(-8).toUpperCase()} received from this draft; stock updated.`);
  };

  const finalizeDraft = async (draft: PurchaseDraftDoc) => {
    if (!window.confirm(`Finalize this draft${draft.vendorName ? ` from ${draft.vendorName}` : ''}? Stock will be added and the receipt recorded.`)) return;
    setBusy(true);
    try {
      const purchaseId = await finalizePurchaseDraft(draft.id, operatorId, operatorName);
      await applyFinalizedDraft(purchaseId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not finalize this draft.');
    } finally {
      setBusy(false);
    }
  };

  const finalizeActiveDraft = async () => {
    if (!activePurchaseDraftId) return;
    const input = draftInputFromEditor();
    if (!input) return;
    if (!window.confirm(`Finalize this draft${input.vendorName ? ` from ${input.vendorName}` : ''}? Stock will be added and the receipt recorded.`)) return;
    setBusy(true);
    try {
      await savePurchaseDraft(activePurchaseDraftId, input, operatorId, operatorName);
      const purchaseId = await finalizePurchaseDraft(activePurchaseDraftId, operatorId, operatorName);
      await applyFinalizedDraft(purchaseId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not finalize this draft.');
    } finally {
      setBusy(false);
    }
  };

  const cancelDraft = async (draft: PurchaseDraftDoc) => {
    if (!window.confirm(`Cancel this draft${draft.vendorName ? ` from ${draft.vendorName}` : ''}? It stays in the list as cancelled.`)) return;
    setBusy(true);
    try {
      await cancelPurchaseDraft(draft.id, operatorId, operatorName);
      if (activePurchaseDraftId === draft.id) {
        setActivePurchaseDraftId(null);
        resetPurchaseEditor();
      }
      toast.success('Draft cancelled.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not cancel this draft.');
    } finally {
      setBusy(false);
    }
  };

  const removeDraft = async (draft: PurchaseDraftDoc) => {
    if (!window.confirm('Delete this draft permanently?')) return;
    setBusy(true);
    try {
      await deletePurchaseDraft(draft.id);
      if (activePurchaseDraftId === draft.id) {
        setActivePurchaseDraftId(null);
        resetPurchaseEditor();
      }
      toast.success('Draft deleted.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete this draft.');
    } finally {
      setBusy(false);
    }
  };

  const openPurchaseEditor = (purchase: any) => {
    setEditingPurchase(purchase);
    setPurchaseEditDraft({
      locationId: purchase.locationId || defaultLocationId,
      vendorId: purchase.vendorId || vendors.find((vendor) => vendor.name === (purchase.vendorName || purchase.supplier))?.id || '',
      reference: purchase.reference || '',
      notes: purchase.notes || '',
      items: (purchase.items || []).map((item: PurchaseLine) => ({ ...item })),
    });
  };

  const savePurchaseEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingPurchase || !purchaseEditDraft) return;
    const vendor = vendors.find((entry) => entry.id === purchaseEditDraft.vendorId);
    if (!vendor) { toast.error('Choose a vendor for this receipt.'); return; }
    setBusy(true);
    try {
      await revisePurchase(editingPurchase.id, purchaseEditDraft.items, vendor.id, vendor.name, purchaseEditDraft.reference, purchaseEditDraft.notes, purchaseEditDraft.locationId || defaultLocationId, operatorId, operatorName);
      setEditingPurchase(null);
      setPurchaseEditDraft(null);
      setRecordDialog(null);
      await refresh();
      await onInventoryChanged();
      toast.success('Purchase receipt corrected and inventory updated.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this receipt.');
    } finally { setBusy(false); }
  };

  const handleReversePurchase = async (purchase: any) => {
    if (purchase.status === 'reversed') return;
    if (!window.confirm(`Reverse purchase #${purchase.id.slice(-8).toUpperCase()}? This removes its received quantities from stock and keeps the receipt in history as reversed.`)) return;
    setBusy(true);
    try {
      await reversePurchase(purchase.id, operatorId, operatorName);
      setRecordDialog(null);
      await refresh();
      await onInventoryChanged();
      toast.success('Purchase reversed and inventory updated.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not reverse this purchase.');
    } finally { setBusy(false); }
  };

  const addManualLine = () => {
    const product = posProduct;
    const variant = product?.variants?.find((entry) => entry.id === posVariantId);
    const lineQuantity = Math.floor(Number(posQuantity) || 0);
    if (!product) {
      toast.error('Choose a product first.');
      return;
    }
    if (!product.variants?.length) {
      toast.error('Configure variation lines and allocate the existing stock before selling this item.');
      return;
    }
    if (!variant) {
      toast.error('Choose the size and color variant.');
      return;
    }
    const stock = stockForVariant(product.id, variant?.id);
    const existingQuantity = manualLines.filter((line) => line.productId === product.id && line.variantId === (variant?.id || null)).reduce((sum, line) => sum + line.quantity, 0);
    if (lineQuantity < 1 || lineQuantity + existingQuantity > stock) {
      toast.error(`Only ${Math.max(0, stock - existingQuantity)} available for this selection.`);
      return;
    }

    setManualLines((current) => [...current, {
      productId: product.id,
      name: product.name,
      imageUrl: variant?.imageUrl || product.imageUrl,
      quantity: lineQuantity,
      price: product.price,
      variantId: variant?.id || null,
      variantLabel: variant ? getVariantLabel(variant, product.variationAttributes) : null,
      variantAttributes: variant?.attributes || {},
    }]);
    setPosProduct(null);
    setPosVariantId('');
    setPosQuantity('1');
  };

  const changeCartQuantity = (lineIndex: number, amount: number) => {
    const line = manualLines[lineIndex];
    if (!line) return;
    const product = products.find((entry) => entry.id === line.productId);
    const stock = stockForVariant(line.productId, line.variantId);
    const matchingQuantity = manualLines
      .filter((entry) => entry.productId === line.productId && entry.variantId === line.variantId)
      .reduce((sum, entry) => sum + entry.quantity, 0);
    if (amount > 0 && matchingQuantity >= stock) {
      toast.error(`Only ${stock} in stock for ${line.name}${line.variantLabel ? ` (${line.variantLabel})` : ''}.`);
      return;
    }
    setManualLines((current) => current.flatMap((entry, index) => index !== lineIndex
      ? [entry]
      : entry.quantity + amount <= 0
        ? []
        : [{ ...entry, quantity: entry.quantity + amount }]));
  };

  const submitManualSale = async (event: React.FormEvent) => {
    event.preventDefault();
    if (manualLines.length === 0) {
      toast.error('Add at least one item to the sale.');
      return;
    }
    if (!posLocationId) {
      toast.error('Choose the location for this sale.');
      return;
    }
    if (paymentMethod === 'bank_transfer' && !paymentAccountId) {
      toast.error('Choose which bank account received this transfer.');
      return;
    }
    setBusy(true);
    try {
      await createManualSale(manualLines, paymentMethod, paymentMethod === 'cash' ? null : paymentAccountId, customerName, {
        type: priceAdjustmentMode,
        amount: Math.abs(priceAdjustment),
        reason: priceAdjustmentMode === 'none' ? '' : priceAdjustmentReason,
      }, posLocationId);
      setManualLines([]);
      setCustomerName(DEFAULT_CUSTOMER_NAME);
      setPriceAdjustmentMode('none');
      setPriceAdjustmentValue('');
      setPriceAdjustmentReason('');
      await refresh();
      onInventoryChanged();
      toast.success('Sale recorded and inventory updated.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record sale.');
    } finally {
      setBusy(false);
    }
  };

  const confirmOrder = async (orderId: string) => {
    if (!window.confirm('Confirm payment has been received and the items are available, then approve this order for packing?')) return;
    setBusy(true);
    try {
      await approveOrder(orderId, true);
      await refresh();
      onInventoryChanged();
      toast.success('Order approved, sale recorded, and sent to packing.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not complete this order.');
    } finally {
      setBusy(false);
    }
  };

  const splitStockFor = (locationId: string, productId: string, variantId: string | null | undefined) => Math.max(0, Number(splitInventory[`${locationId}:${productId}`]?.[variantId || ''] ?? 0));
  const splitStockForFrom = (inventory: Record<string, Record<string, number>>, locationId: string, productId: string, variantId: string | null | undefined) => Math.max(0, Number(inventory[`${locationId}:${productId}`]?.[variantId || ''] ?? 0));

  const openSplitDialog = async (order: any) => {
    setBusy(true);
    try {
      const inventories: Record<string, Record<string, number>> = {};
      await Promise.all(activeLocations.map(async (location) => {
        const snapshot = await getDocs(collection(db, 'locations', location.id, 'inventory'));
        for (const entry of snapshot.docs) inventories[`${location.id}:${entry.id}`] = locationVariantStock(entry.data());
      }));
      setSplitInventory(inventories);
      const items = Array.isArray(order.items) ? order.items : [];
      setSplitAllocations(items.map((item: any, itemIndex: number) => {
        const quantity = Number(item.quantity) || 0;
        const chosen = activeLocations.find((location) => splitStockForFrom(inventories, location.id, item.productId, item.variantId) >= quantity);
        return {
          itemIndex,
          lines: activeLocations.map((location) => ({
            locationId: location.id,
            quantity: chosen?.id === location.id ? quantity : 0,
          })),
        };
      }));
      setSplitOrder(order);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load location stock.');
    } finally {
      setBusy(false);
    }
  };

  const updateSplitQuantity = (itemIndex: number, locationId: string, quantity: number) => {
    setSplitAllocations((current) => current.map((allocation) => allocation.itemIndex !== itemIndex
      ? allocation
      : {
        ...allocation,
        lines: allocation.lines.map((line) => line.locationId === locationId ? { ...line, quantity: Math.max(0, Math.floor(quantity)) } : line),
      }));
  };

  const submitSplitOrder = async () => {
    if (!splitOrder) return;
    const items = Array.isArray(splitOrder.items) ? splitOrder.items : [];
    if (splitAllocations.length !== items.length) {
      toast.error('Refresh the order and try again.');
      return;
    }
    for (const allocation of splitAllocations) {
      const item = items[allocation.itemIndex];
      const lines = allocation.lines.filter((line) => line.quantity > 0);
      const total = lines.reduce((sum, line) => sum + line.quantity, 0);
      if (total !== Number(item.quantity)) {
        toast.error(`${item.name}: allocate exactly ${item.quantity} unit${item.quantity === 1 ? '' : 's'}.`);
        return;
      }
    }
    setBusy(true);
    try {
      const allocations = splitAllocations.map((allocation) => ({
        itemIndex: allocation.itemIndex,
        lines: allocation.lines.filter((line) => line.quantity > 0),
      }));
      await approveOrder(splitOrder.id, true, allocations);
      setSplitOrder(null);
      setSplitAllocations([]);
      await refresh();
      onInventoryChanged();
      toast.success('Split order approved, sale recorded, and sent to packing.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not approve this split order.');
    } finally {
      setBusy(false);
    }
  };

  const openOrderEditor = (order: any) => {
    setEditingPendingOrder(order);
    setOrderEditQuantities((order.items || []).map((item: any) => Number(item.quantity) || 0));
  };

  const saveOrderRevision = async () => {
    if (!editingPendingOrder) return;
    setBusy(true);
    try {
      const result = await httpsCallable(functions, 'revisePendingOrder')({ orderId: editingPendingOrder.id, quantities: orderEditQuantities });
      const data = result.data as { total: number; refundDue: number; removedLines: number };
      await refresh();
      setEditingPendingOrder(null);
      toast.success(data.refundDue > 0
        ? `Order updated to ${money(data.total)}. Send the customer ${money(data.refundDue)} before approval.`
        : `Order updated to ${money(data.total)}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this order.');
    } finally {
      setBusy(false);
    }
  };

  const confirmOrderRefundSent = async (order: any) => {
    if (!isManager) return;
    if (!window.confirm(`Confirm that you sent the customer the ${money(order.refundDue)} refund for this order?`)) return;
    setBusy(true);
    try {
      await httpsCallable(functions, 'confirmOrderRefund')({ orderId: order.id });
      await refresh();
      toast.success('Refund recorded. The adjusted order can now be approved.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record the refund.');
    } finally {
      setBusy(false);
    }
  };

  const cancelOrder = async (orderId: string) => {
    if (!window.confirm('Cancel this pending order? No inventory will be changed.')) return;
    try {
      await httpsCallable(functions, 'cancelPendingOrder')({ orderId });
      await refresh();
      toast.success('Order cancelled.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not cancel this order.');
    }
  };

  const confirmPayment = async (orderId: string) => {
    if (!window.confirm('Confirm that the transfer has cleared in the bank account?')) return;
    setBusy(true);
    try {
      await httpsCallable(functions, 'confirmOrderPayment')({ orderId });
      await refresh();
      toast.success('Payment confirmed. An attendant can now approve and pack the order.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not confirm payment.');
    } finally {
      setBusy(false);
    }
  };

  const updateFulfillment = async (orderId: string, status: 'dispatched') => {
    setBusy(true);
    try {
      await httpsCallable(functions, 'updateOrderFulfillment')({ orderId, status });
      await refresh();
      toast.success('Order marked as dispatched.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update fulfillment.');
    } finally {
      setBusy(false);
    }
  };

  const handleReverseSale = async (sale: any) => {
    const alreadyReturned = sale.returnedItems || [];
    setReturnSaleRecord(sale);
    setReturnQuantities((sale.items || []).map((item: any, index: number) => {
      const returned = alreadyReturned.filter((line: any) => line.originalIndex === index).reduce((sum: number, line: any) => sum + Number(line.quantity || 0), 0);
      return String(Math.max(0, Number(item.quantity || 0) - returned));
    }));
    setReturnReason('');
  };

  const submitSaleReturn = async () => {
    if (!returnSaleRecord || !returnReason.trim()) {
      toast.error('Enter a return reason.');
      return;
    }
    const items = returnQuantities.map((quantity, originalIndex) => ({ originalIndex, quantity: Math.floor(Number(quantity) || 0) })).filter((line) => line.quantity > 0);
    if (items.length === 0) {
      toast.error('Enter at least one quantity to return.');
      return;
    }
    setBusy(true);
    try {
      await returnSaleItems(returnSaleRecord.id, returnReason, items);
      setReturnSaleRecord(null);
      await refresh();
      onInventoryChanged();
      toast.success('Return recorded and inventory restored.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not record this return.');
    } finally {
      setBusy(false);
    }
  };

  const renderDateRangeFilter = (prefix: string) => (
    <div className="flex flex-wrap items-end gap-2">
      <div className="space-y-1">
        <Label htmlFor={`${prefix}DatePreset`} className="text-xs text-gray-500">Date range</Label>
        <select id={`${prefix}DatePreset`} value={datePreset} onChange={(event) => setDatePreset(event.target.value as SalesDatePreset)} className="h-10 min-w-40 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black">
          <option value="today">Today</option>
          <option value="this_month">This month</option>
          <option value="last_month">Last month</option>
          <option value="this_year">This year</option>
          <option value="custom">Custom dates</option>
        </select>
      </div>
      {datePreset === 'custom' && <>
        <div className="space-y-1"><Label htmlFor={`${prefix}DateFrom`} className="text-xs text-gray-500">From</Label><Input id={`${prefix}DateFrom`} type="date" value={customDateFrom} max={customDateTo || undefined} onChange={(event) => setCustomDateFrom(event.target.value)} className="w-36" /></div>
        <div className="space-y-1"><Label htmlFor={`${prefix}DateTo`} className="text-xs text-gray-500">To</Label><Input id={`${prefix}DateTo`} type="date" value={customDateTo} min={customDateFrom || undefined} onChange={(event) => setCustomDateTo(event.target.value)} className="w-36" /></div>
      </>}
    </div>
  );

  return (
    <div className="space-y-8">
      {isManager && activeTab === 'overview' && <section className="space-y-4" aria-label="Sales summary">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-bold text-gray-900">Sales overview</h2><p className="mt-1 text-sm text-gray-500">Sales, payment mix, and profit for the selected period.</p></div><div className="flex flex-wrap items-end gap-2">{renderDateRangeFilter('dashboard')}<Button type="button" variant="outline" onClick={() => setRecordDialog({ kind: 'sale', record: recentSales[0] })} disabled={!recentSales[0]}><Eye className="mr-2 h-4 w-4" />Latest sale</Button></div></div>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Net sales revenue</p><p className="mt-2 break-words text-xl font-bold tabular-nums text-gray-900 sm:text-2xl">{money(dashboardRevenue)}</p><p className="mt-1 text-xs text-gray-500">{dashboardSales.length} sales after returns</p></div>
        <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Cost of goods sold</p><p className="mt-2 break-words text-xl font-bold tabular-nums text-gray-900 sm:text-2xl">{money(dashboardCost)}</p><p className="mt-1 text-xs text-gray-500">From recorded purchase costs</p></div>
        <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Gross profit</p><p className={`mt-2 break-words text-xl font-bold tabular-nums sm:text-2xl ${dashboardGrossProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{money(dashboardGrossProfit)}</p><p className="mt-1 text-xs text-gray-500">Before operating expenses</p></div>
        <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Discounts / surcharges</p><p className="mt-2 break-words text-xl font-bold tabular-nums text-gray-900 sm:text-2xl">{money(dashboardDiscounts)} / {money(dashboardSurcharges)}</p><p className="mt-1 text-xs text-gray-500">Recorded with reason on POS sales</p></div>
        <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Inventory value at cost</p><p className="mt-2 break-words text-xl font-bold tabular-nums text-gray-900 sm:text-2xl">{money(inventoryValuation.costValue)}</p><p className="mt-1 text-xs text-gray-500">Retail value {money(inventoryValuation.retailValue)}{inventoryValuation.unitsWithoutCost ? ` · ${inventoryValuation.unitsWithoutCost} units missing cost` : ''}</p></div>
        <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Payment mix · selected period</p>{tenderBreakdown.length === 0 ? <p className="mt-2 text-sm text-gray-500">No completed sales.</p> : <div className="mt-2 space-y-1">{tenderBreakdown.map(([label, entry]) => <div key={label} className="flex items-center justify-between gap-3 text-xs"><span className="truncate text-gray-600">{label} <span className="text-gray-400">({entry.count})</span></span><span className="shrink-0 font-semibold text-gray-900">{money(entry.total)}</span></div>)}</div>}</div>
        <div className="rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Orders awaiting review</p><p className="mt-2 text-2xl font-bold text-amber-700">{pendingOrders.length}</p><p className="mt-1 text-xs text-gray-500">Payment and stock confirmation</p></div>
        <div className="rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Sales returned · selected period</p><p className="mt-2 text-2xl font-bold text-gray-900">{filteredSales.filter((sale) => sale.status === 'returned' || sale.status === 'partially_returned').length}</p><p className="mt-1 text-xs text-gray-500">Full and partial returns</p></div>
        </div>
      </section>}

      {isManager && activeTab === 'payments' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div><h2 className="text-lg font-bold text-gray-900">Bank accounts</h2><p className="mt-1 max-w-2xl text-sm text-gray-500">These accounts appear in online checkout and can be selected when staff record a bank transfer at POS. Add multiple accounts here, then enable the ones customers may pay into.</p></div>
          <Button type="button" variant="outline" onClick={() => openPaymentAccountDialog(null)} className="shrink-0 border-gray-200 text-gray-700"><Plus className="mr-2 h-4 w-4" />Add payment account</Button>
        </div>
        {bankAccounts.length === 0 ? (
          <p className="rounded-xl border border-dashed border-gray-300 px-4 py-7 text-center text-sm text-gray-500">No bank accounts added. Select “Add payment account” to enter the account customers should pay into.</p>
        ) : <div className="overflow-x-auto rounded-xl border border-gray-200">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-100 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Payment account</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {bankAccounts.map((account) => (
                <tr key={account.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium text-gray-900">{account.bankName || '—'}</p>
                    <p className="mt-0.5 text-xs text-gray-500">{account.accountName}{account.accountNumber ? ` · ${account.accountNumber}` : ''}</p>
                  </td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${account.enabled ? 'bg-emerald-50 text-emerald-800' : 'bg-gray-100 text-gray-500'}`}>{account.enabled ? 'Active' : 'Inactive'}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1.5">
                      <Button type="button" size="icon" variant="outline" aria-label={account.enabled ? `Deactivate ${account.bankName || account.accountNumber}` : `Activate ${account.bankName || account.accountNumber}`} disabled={busy} onClick={() => void togglePaymentAccount(account)} className={account.enabled ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50' : 'border-gray-200 text-gray-400 hover:bg-gray-50'}><Power className="h-4 w-4" /></Button>
                      <Button type="button" size="icon" variant="outline" aria-label={`Edit ${account.bankName || account.accountNumber}`} disabled={busy} onClick={() => openPaymentAccountDialog(account)} className="border-gray-200 text-gray-600 hover:text-black"><Pencil className="h-4 w-4" /></Button>
                      <Button type="button" size="icon" variant="outline" aria-label={`Delete ${account.bankName || account.accountNumber}`} disabled={busy} onClick={() => void deletePaymentAccount(account)} className="border-gray-200 text-red-500 hover:border-red-500 hover:bg-red-500 hover:text-white"><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
        {bankAccounts.length > 0 && enabledBankAccounts(bankAccounts).length === 0 && <p className="mt-3 text-sm text-amber-700">Enable at least one bank account for online checkout.</p>}
        <div className="mt-8 border-t border-gray-100 pt-6">
          <h3 className="font-semibold text-gray-900">Payment methods at POS</h3>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">These options control how staff record walk-in sales. Online checkout currently uses bank transfer.</p>
          <div className="mt-4 flex flex-wrap gap-3">
            {(['cash', 'bank_transfer'] as PaymentMethod[]).map((method) => {
              const enabled = paymentDetails.enabledPaymentMethods.includes(method);
              return <label key={method} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-4 text-sm font-medium ${enabled ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-gray-200 text-gray-600'}`}><input type="checkbox" checked={enabled} onChange={() => void savePaymentMethods(enabled ? paymentDetails.enabledPaymentMethods.filter((entry) => entry !== method) : [...paymentDetails.enabledPaymentMethods, method])} className="h-4 w-4 accent-emerald-700" />{method === 'cash' ? 'Accept cash' : 'Accept bank transfers'}</label>;
            })}
          </div>
          {paymentDetails.enabledPaymentMethods.length === 0 && <p className="mt-3 text-sm text-amber-700">Enable at least one payment method before staff record a sale.</p>}
        </div>
      </section>}

      <Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{editingPaymentAccount ? 'Edit payment account' : 'Add payment account'}</DialogTitle><DialogDescription>These accounts appear in online checkout and can be selected when staff record a bank transfer at POS.</DialogDescription></DialogHeader>
          <form onSubmit={savePaymentAccount} className="space-y-3">
            <div className="space-y-1"><Label htmlFor="paymentBankName">Bank name</Label><Input id="paymentBankName" value={paymentForm.bankName} onChange={(event) => setPaymentForm((form) => ({ ...form, bankName: event.target.value }))} placeholder="e.g. Opay" required /></div>
            <div className="space-y-1"><Label htmlFor="paymentAccountName">Account name</Label><Input id="paymentAccountName" value={paymentForm.accountName} onChange={(event) => setPaymentForm((form) => ({ ...form, accountName: event.target.value }))} placeholder="Account holder name" required /></div>
            <div className="space-y-1"><Label htmlFor="paymentAccountNumber">Account number</Label><Input id="paymentAccountNumber" inputMode="numeric" value={paymentForm.accountNumber} onChange={(event) => setPaymentForm((form) => ({ ...form, accountNumber: event.target.value.replace(/\D/g, '').slice(0, 10) }))} placeholder="10-digit account number" required /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setPaymentDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? 'Saving...' : editingPaymentAccount ? 'Save account' : 'Add account'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {activeTab === 'orders' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="text-lg font-bold text-gray-900">Pending online orders</h2><p className="mt-1 text-sm text-gray-500">Verify availability and payment before completing an order.</p></div>
          <span className="text-sm font-semibold text-amber-700">{pendingOrders.length} awaiting review</span>
        </div>
        {loading ? <p className="py-6 text-sm text-gray-500">Loading orders...</p> : pendingOrders.length === 0 ? <p className="py-6 text-sm text-gray-500">No orders are waiting for confirmation.</p> : (
          <div className="divide-y divide-gray-100">
            {pendingOrders.map((order) => (
              <article key={order.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900">Order #{order.id.slice(-8).toUpperCase()}</p>
                    <p className="mt-1 break-words text-xs text-gray-500">{dateValue(order.createdAt).toLocaleString()} · {order.customerName || order.email || 'Customer'}{order.businessName ? ` · ${order.businessName}` : ''} · Bank transfer</p>
                  </div>
                  <p className="font-bold text-gray-900">{isManager ? money(order.total) : 'Amount hidden'}</p>
                </div>
                <p className="mt-3 text-sm text-gray-600">{(order.items || []).reduce((sum: number, item: any) => sum + Number(item.quantity || 0), 0)} units across {(order.items || []).length} products</p>
                <p className="mt-2 line-clamp-2 text-xs text-gray-500">{(order.items || []).map((item: any) => `${item.name}${item.variantLabel ? ` (${item.variantLabel})` : ''} × ${item.quantity}`).join(' · ')}</p>
                <p className={`mt-3 inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${order.paymentStatus === 'awaiting_confirmation' ? 'bg-blue-50 text-blue-800' : order.paymentStatus === 'awaiting_payment' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>{order.paymentStatus === 'awaiting_confirmation' ? 'Customer reports transfer sent · verify in bank' : order.paymentStatus === 'awaiting_payment' ? 'Waiting for customer transfer' : `Payment: ${String(order.paymentStatus || 'awaiting confirmation').replaceAll('_', ' ')}`}</p>
                {order.shippingStatus === 'awaiting_quote' && <p className="mt-2 text-xs text-amber-800">Delivery fee still needs a quote.</p>}
                {Number(order.refundDue || 0) > 0 && <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Refund of {money(order.refundDue)} is due before this adjusted order can be approved.</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => setRecordDialog({ kind: 'order', record: order })}><Eye className="mr-2 h-4 w-4" />View order</Button>
                  {isManager && <Button disabled={busy} variant="outline" onClick={() => openOrderEditor(order)}><Pencil className="mr-2 h-4 w-4" />Adjust items</Button>}
                  {Number(order.refundDue || 0) > 0 && isManager && <Button disabled={busy} onClick={() => void confirmOrderRefundSent(order)} className="bg-amber-700 text-white hover:bg-amber-800">Confirm refund sent</Button>}
                  {canApproveOrders && <Button disabled={busy || Number(order.refundDue || 0) > 0} onClick={() => void confirmOrder(order.id)} className="bg-emerald-700 text-white hover:bg-emerald-800"><PackageCheck className="mr-2 h-4 w-4" />Confirm payment & approve</Button>}
                  {canApproveOrders && canSplitOrders && <Button disabled={busy || Number(order.refundDue || 0) > 0} variant="outline" onClick={() => void openSplitDialog(order)}><Store className="mr-2 h-4 w-4" />Split & approve</Button>}
                  <Button disabled={busy} variant="outline" onClick={() => void cancelOrder(order.id)}>Cancel request</Button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>}

      {activeTab === 'orders' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-5"><h2 className="text-lg font-bold text-gray-900">Orders being fulfilled</h2><p className="mt-1 text-sm text-gray-500">Pack approved orders, then record dispatch and delivery.</p></div>
        {orders.filter((order) => order.status === 'processing').length === 0 ? <p className="py-5 text-sm text-gray-500">No orders are currently being fulfilled.</p> : <div className="divide-y divide-gray-100">{orders.filter((order) => order.status === 'processing').map((order) => { const wasDispatched = order.fulfillmentStatus === 'dispatched' || order.fulfillmentStatus === 'delivered'; return <article key={order.id} className="flex flex-wrap items-center justify-between gap-4 py-4"><div className="min-w-0"><p className="font-semibold text-gray-900">Order #{order.id.slice(-8).toUpperCase()}</p><p className="mt-1 text-xs capitalize text-gray-500">{wasDispatched ? 'dispatched' : order.fulfillmentStatus || 'packing'} · {(order.items || []).length} products</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setRecordDialog({ kind: 'order', record: order })}><Eye className="mr-2 h-4 w-4" />View</Button>{!wasDispatched && <Button disabled={busy} onClick={() => void updateFulfillment(order.id, 'dispatched')}><Truck className="mr-2 h-4 w-4" />Mark dispatched</Button>}</div></article>; })}</div>}
      </section>}

      {canSell && activeTab === 'pos' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div><h2 className="text-lg font-bold text-gray-900">Walk-in sale</h2><p className="mt-1 text-sm text-gray-500">Select items and variants, then complete payment at the counter.</p></div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <select aria-label="Filter products by category" value={posCategory} onChange={(event) => setPosCategory(event.target.value)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm sm:w-44">
              <option value="all">All categories</option>
              {posCategories.map((category) => <option key={normalizeCategoryName(category)} value={normalizeCategoryName(category)}>{category}</option>)}
            </select>
            <div className="relative w-full sm:w-72"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" /><Input value={posSearch} onChange={(event) => setPosSearch(event.target.value)} placeholder="Search products" className="pl-9" /></div>
          </div>
        </div>
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="order-2 grid content-start grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:order-1">
            {products.filter((product) => product.status !== 'inactive' && (posCategory === 'all' || normalizeCategoryName(product.category || '') === posCategory) && (product.name.toLowerCase().includes(posSearch.toLowerCase()) || String(product.category || '').toLowerCase().includes(posSearch.toLowerCase()))).map((product) => {
              const inStock = product.status !== 'inactive' && !!product.variants?.length && product.variants.some((variant) => stockForVariant(product.id, variant.id) > 0);
              return <button key={product.id} type="button" disabled={!inStock} onClick={() => { setPosProduct(product); setPosVariantId(''); setPosQuantity('1'); }} className="overflow-hidden rounded-lg border border-gray-200 bg-white text-left transition-colors hover:border-gray-500 disabled:cursor-not-allowed disabled:opacity-50">
                <div className="aspect-[4/3] bg-gray-100">{product.imageUrl ? <img src={product.imageUrl} alt={product.name} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-gray-300"><Box className="h-8 w-8" /></div>}</div>
                <div className="p-3"><p className="line-clamp-2 min-h-10 text-sm font-semibold text-gray-900">{product.name}</p><div className="mt-2 flex items-center justify-between gap-2"><span className="text-sm font-bold">{money(product.price)}</span><span className="text-xs text-gray-500">{product.variants?.length ? `${product.variants.reduce((sum, variant) => sum + stockForVariant(product.id, variant.id), 0)} left` : 'Variation setup needed'}
</span></div></div>
              </button>;
            })}
          </div>

          <aside className="order-1 flex flex-col rounded-lg border border-gray-200 bg-gray-50 p-4 xl:order-2 xl:sticky xl:top-4 xl:h-[calc(100vh-7rem)] xl:rounded-none xl:border-0 xl:bg-transparent xl:p-0 xl:pl-5">
            <div className="shrink-0 border-b border-gray-200 pb-4">
              <div className="mb-3 flex items-center justify-between"><h3 className="font-bold text-gray-900">Sale cart</h3><span className="text-sm text-gray-500">{manualLines.reduce((sum, line) => sum + line.quantity, 0)} items</span></div>
              <form onSubmit={submitManualSale} className="space-y-3">
                                <div className="space-y-1"><Label htmlFor="customerName">Customer (optional)</Label><Input id="customerName" value={customerName} onChange={(event) => setCustomerName(event.target.value)} onFocus={(event) => event.target.select()} placeholder={DEFAULT_CUSTOMER_NAME} /></div>
                <div className="space-y-1"><Label htmlFor="posLocation">Selling location</Label><select id="posLocation" value={posLocationId} onChange={(event) => { setPosLocationId(event.target.value); setManualLines([]); }} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="">Select location</option>{activeLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></div>
                <div className="space-y-1"><Label htmlFor="paymentMethod">Payment method</Label>
<select id="paymentMethod" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as PaymentMethod)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">{paymentDetails.enabledPaymentMethods.map((method) => <option key={method} value={method}>{method === 'cash' ? 'Cash' : 'Bank transfer'}</option>)}</select></div>
                {paymentMethod === 'bank_transfer' && <div className="space-y-1"><Label htmlFor="posPaymentAccount">Paid into</Label><select id="posPaymentAccount" value={paymentAccountId} onChange={(event) => setPaymentAccountId(event.target.value)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">{enabledBankAccounts(bankAccounts).length === 0 ? <option value="">No bank account configured</option> : enabledBankAccounts(bankAccounts).map((account) => <option key={account.id} value={account.id}>{account.bankName} · {account.accountNumber}</option>)}</select></div>}
                <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-3">
                  <div className="space-y-1"><Label htmlFor="adjustmentMode">Price adjustment</Label><select id="adjustmentMode" value={priceAdjustmentMode} onChange={(event) => setPriceAdjustmentMode(event.target.value as typeof priceAdjustmentMode)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="none">No adjustment</option><option value="discount">Discount</option><option value="surcharge">Surcharge (extra charge)</option></select></div>
                  {priceAdjustmentMode !== 'none' && <>
                    <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-2"><div className="space-y-1"><Label htmlFor="adjustmentValue">{priceAdjustmentMode === 'discount' ? 'Discount' : 'Extra charge'}</Label><Input id="adjustmentValue" type="number" min="0" step="0.01" value={priceAdjustmentValue} onChange={(event) => setPriceAdjustmentValue(event.target.value)} placeholder="Enter amount" /></div><div className="space-y-1"><Label htmlFor="adjustmentType">Type</Label><select id="adjustmentType" value={priceAdjustmentType} onChange={(event) => setPriceAdjustmentType(event.target.value as typeof priceAdjustmentType)} className="h-10 w-full rounded-md border border-input bg-white px-2 text-sm"><option value="amount">Amount</option><option value="percent">Percent</option></select></div></div>
                    <div className="space-y-1"><Label htmlFor="adjustmentReason">Reason (required)</Label><Input id="adjustmentReason" value={priceAdjustmentReason} onChange={(event) => setPriceAdjustmentReason(event.target.value)} placeholder="e.g. loyalty discount or urgent delivery" /></div>
                  </>}
                  <div className="flex justify-between text-sm"><span className="text-gray-500">Catalog subtotal</span><span>{money(manualTotal)}</span></div>
                  {priceAdjustment !== 0 && <div className="flex justify-between text-sm"><span className="text-gray-500">{priceAdjustmentMode === 'discount' ? 'Discount' : 'Surcharge'}</span><span className={priceAdjustmentMode === 'discount' ? 'text-emerald-700' : 'text-amber-700'}>{priceAdjustmentMode === 'discount' ? '−' : '+'}{money(Math.abs(priceAdjustment))}</span></div>}
                  <div className="flex items-center justify-between border-t border-gray-100 pt-2 text-lg font-bold"><span>Total</span><span className="tabular-nums">{money(manualNetTotal)}</span></div>
                </div>
                <Button type="submit" disabled={busy || !posLocationId || manualLines.length === 0 || paymentDetails.enabledPaymentMethods.length === 0 || (paymentMethod === 'bank_transfer' && !paymentAccountId) || (priceAdjustmentMode !== 'none' && !priceAdjustmentReason.trim())}
 className="h-11 w-full bg-black text-white hover:bg-gray-800">{busy ? 'Saving sale...' : 'Complete sale'}</Button>
              </form>
            </div>
            {manualLines.length === 0 ? <div className="flex flex-1 items-center justify-center py-6 text-center text-sm text-gray-500">Choose a product to start this sale.</div> : <div className="max-h-[45vh] min-h-0 flex-1 divide-y divide-gray-100 overflow-y-auto xl:max-h-none">
              {manualLines.map((line, index) => <div key={`${line.productId}-${line.variantId}-${index}`} className="flex gap-3 py-3">
                <img src={line.imageUrl || ''} alt={line.name} className="h-16 w-14 shrink-0 rounded-md bg-gray-100 object-cover" />
                <div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-2"><div><p className="line-clamp-1 text-sm font-semibold text-gray-900">{line.name}</p><p className="text-xs text-gray-500">{line.variantLabel || 'Standard'}</p></div><button type="button" aria-label="Remove item" onClick={() => setManualLines((current) => current.filter((_, lineIndex) => lineIndex !== index))} className="p-1 text-gray-400 hover:text-red-600"><Trash2 className="h-4 w-4" /></button></div>
                  <div className="mt-2 flex items-center justify-between gap-2"><div className="flex items-center rounded-md border border-gray-200"><Button type="button" variant="ghost" size="icon" aria-label="Decrease quantity" className="h-7 w-7" onClick={() => changeCartQuantity(index, -1)}><Minus className="h-3 w-3" /></Button><span className="w-7 text-center text-sm">{line.quantity}</span><Button type="button" variant="ghost" size="icon" aria-label="Increase quantity" className="h-7 w-7" onClick={() => changeCartQuantity(index, 1)}><Plus className="h-3 w-3" /></Button></div><span className="text-sm font-semibold">{money(line.price * line.quantity)}</span></div>
                </div>
              </div>)}
            </div>}
          </aside>
        </div>
      </section>}

      <Dialog open={!!posProduct} onOpenChange={(open) => !open && setPosProduct(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>{posProduct?.name}</DialogTitle><DialogDescription>{posProduct?.category} · {money(posProduct?.price || 0)}</DialogDescription></DialogHeader>
          {posProduct && <div className="grid gap-5 sm:grid-cols-[180px_1fr]">{(posProduct.variants?.find((variant) => variant.id === posVariantId)?.imageUrl || posProduct.imageUrl) ? <img src={posProduct.variants?.find((variant) => variant.id === posVariantId)?.imageUrl || posProduct.imageUrl} alt={posProduct.name} className="aspect-[4/5] w-full rounded-lg bg-gray-100 object-cover" /> : <div className="flex aspect-[4/5] w-full items-center justify-center rounded-lg bg-gray-100 text-gray-300"><Box className="h-12 w-12" /></div>}<div className="space-y-4">
            {!!posProduct.variants?.length && <fieldset className="space-y-2"><legend className="text-sm font-semibold">Available variations</legend><div className="grid gap-2">{posProduct.variants.map((variant) => <label key={variant.id} className={`flex cursor-pointer items-center justify-between rounded-md border px-3 py-2 text-sm ${posVariantId === variant.id ? 'border-black bg-gray-50' : 'border-gray-200'} ${stockForVariant(posProduct.id, variant.id) <= 0 ? 'cursor-not-allowed opacity-40' : ''}`}><span className="flex items-center gap-2"><input type="radio" name="pos-variant" disabled={stockForVariant(posProduct.id, variant.id) <= 0} checked={posVariantId === variant.id} onChange={() => setPosVariantId(variant.id)} />{getVariantLabel(variant, posProduct.variationAttributes)}</span><span className="text-xs text-gray-500">{stockForVariant(posProduct.id, variant.id)} available</span></label>
)}</div></fieldset>}
            <div className="space-y-2"><Label htmlFor="posQuantity">Quantity</Label><Input id="posQuantity" type="number" min="1" max={stockForVariant(posProduct.id, posVariantId)}
 value={posQuantity} onChange={(event) => setPosQuantity(event.target.value)} /></div>
          </div></div>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setPosProduct(null)}>Cancel</Button><Button type="button" disabled={!!posProduct?.variants?.length && !posVariantId} onClick={addManualLine}><Plus className="mr-2 h-4 w-4" />Add to sale cart</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {isManager && activeTab === 'purchases' && <div className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Active drafts</p><p className="mt-2 text-2xl font-extrabold tabular-nums text-gray-900">{activeDraftCount}</p><p className="mt-1 text-xs text-gray-500">Open or awaiting review</p></div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Awaiting review</p><p className="mt-2 text-2xl font-extrabold tabular-nums text-amber-900">{pendingReviewCount}</p><p className="mt-1 text-xs text-amber-700">Ready to finalize</p></div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Received receipts</p><p className="mt-2 text-2xl font-extrabold tabular-nums text-emerald-900">{receivedPurchaseCount}</p><p className="mt-1 text-xs text-emerald-700">Stock-changing purchases</p></div>
          <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Total purchased</p><p className="mt-2 break-words text-xl font-extrabold tabular-nums text-gray-900 sm:text-2xl">{money(receivedPurchaseTotal)}</p><p className="mt-1 text-xs text-gray-500">Across non-reversed receipts</p></div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white p-2 shadow-sm">
          <div role="tablist" aria-label="Purchases sections" className="flex flex-wrap gap-1">
            {([{ id: 'drafts', label: 'Drafts', count: activeDraftCount }, { id: 'editor', label: 'Editor', count: activePurchaseDraftId ? 1 : 0 }, { id: 'history', label: 'History', count: recentPurchases.length }] as const).map((tab) => {
              const selected = purchaseViewTab === tab.id;
              return <button key={tab.id} type="button" role="tab" aria-selected={selected} onClick={() => setPurchaseViewTab(tab.id)} className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${selected ? 'bg-black text-white shadow-sm' : 'text-gray-600 hover:bg-gray-100'}`}>{tab.label}<span className={`rounded-full px-2 py-0.5 text-[11px] ${selected ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-600'}`}>{tab.count}</span></button>;
            })}
          </div>
          <p className="px-2 text-xs text-gray-500">Draft → review → finalize. Stock changes only when a draft is finalized.</p>
        </div>
        {purchaseViewTab === 'drafts' && <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-100 bg-gradient-to-br from-gray-50 to-white px-5 py-6 sm:px-8">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-black text-white shadow-sm"><Truck className="h-5 w-5" /></span>
              <div>
                <h2 className="text-lg font-bold text-gray-900">Purchase drafts</h2>
                <p className="mt-1 max-w-xl text-sm text-gray-500">Prepare a purchase from any vendor and save it. A manager can review and finalize it — stock only changes when a draft is finalized.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <Input aria-label="Search purchase drafts" value={purchaseDraftSearch} onChange={(event) => { setPurchaseDraftSearch(event.target.value); setDraftLimit(6); }} placeholder="Search vendor, reference, item…" className="h-10 w-full pl-9 sm:w-56" />
              </div>
              <select aria-label="Filter purchase drafts" value={draftStatusFilter} onChange={(event) => { setDraftStatusFilter(event.target.value as typeof draftStatusFilter); setDraftLimit(6); }} className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black">
                <option value="active">Active ({activeDraftCount})</option>
                <option value="draft">Draft</option>
                <option value="pending_review">Awaiting review</option>
                <option value="finalized">Finalized</option>
                <option value="cancelled">Cancelled</option>
                <option value="all">All drafts</option>
              </select>
              <Button type="button" onClick={() => { setNewDraftVendorId(vendors.find((vendor) => vendor.status !== 'inactive')?.id || ''); setNewDraftDialogOpen(true); }} className="bg-black text-white hover:bg-gray-800"><Plus className="mr-2 h-4 w-4" />New draft</Button>
            </div>
          </div>
          <div className="px-5 py-2 sm:px-8">
            {pagedPurchaseDrafts.length === 0 ? <div className="py-8 text-center"><p className="text-sm text-gray-500">{purchaseDrafts.length === 0 ? 'No purchase drafts yet. Start one with “New draft”.' : 'No drafts match the current search or filter.'}</p>{purchaseDrafts.length > 0 && <Button type="button" variant="outline" size="sm" onClick={() => { setPurchaseDraftSearch(''); setDraftStatusFilter('all'); setDraftLimit(6); }} className="mt-3">Clear filters</Button>}</div> : <div className="divide-y divide-gray-100">{pagedPurchaseDrafts.map((draft) => {
              const draftVendor = draft.vendorName || vendors.find((vendor) => vendor.id === draft.vendorId)?.name || 'Vendor not recorded';
              const draftUnits = (draft.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
              const linkedPurchase = draft.purchaseId ? purchaseRows.find((purchase) => purchase.id === draft.purchaseId) : null;
              const status = draftStatusOf(draft.status);
              const isActive = draft.id === activePurchaseDraftId;
              const isOpen = status === 'draft' || status === 'pending_review';
              return <article key={draft.id} className={`flex flex-wrap items-center justify-between gap-3 py-4 ${isActive ? 'rounded-lg bg-gray-50/70 px-2' : ''}`}>
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-gray-900">{draftVendor}{draft.reference ? ` · ${draft.reference}` : ''}<span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${draftStatusClass[status]}`}>{draftStatusLabel[status]}</span></p>
                  <p className="mt-1 text-xs text-gray-500">{dateValue(draft.updatedAt || draft.createdAt).toLocaleString()} · {(draft.items || []).length} line{(draft.items || []).length === 1 ? '' : 's'} · {draftUnits} unit{draftUnits === 1 ? '' : 's'} · {locationNameFor(draft.locationId || '')} · Created by {staffNameFor(draft.createdBy, draft.createdByName)}
</p>
                  {status === 'pending_review' && draft.submittedBy && <p className="mt-1 text-xs text-amber-700">Submitted for review by {staffNameFor(draft.submittedBy, draft.submittedByName)}</p>}
                  {status === 'finalized' && <p className="mt-1 text-xs text-emerald-700">Finalized by {staffNameFor(draft.finalizedBy, draft.finalizedByName)}{draft.purchaseId ? ` · Receipt #${draft.purchaseId.slice(-8).toUpperCase()}` : ''}</p>}
                  {status === 'cancelled' && <p className="mt-1 text-xs text-red-700">Cancelled by {staffNameFor(draft.cancelledBy, draft.cancelledByName)}</p>}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <p className="mr-1 font-semibold tabular-nums">{money(draft.totalCost || purchaseDraftItemsTotal(draft.items || []))}</p>
                   {isOpen && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => loadDraftIntoEditor(draft)} title="Open this draft in the editor"><Pencil className="mr-2 h-4 w-4" />Open</Button>}
                   {status === 'draft' && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void submitDraft(draft)} title="Send this draft for manager review"><Check className="mr-2 h-4 w-4" />Submit for review</Button>}
                   {isOpen && <Button type="button" size="sm" disabled={busy} onClick={() => void finalizeDraft(draft)} className="bg-black text-white hover:bg-gray-800" title="Add this draft's stock to inventory"><Truck className="mr-2 h-4 w-4" />Finalize & receive</Button>}
                   {status === 'finalized' && linkedPurchase && <Button type="button" size="sm" variant="outline" onClick={() => setRecordDialog({ kind: 'purchase', record: linkedPurchase })}><Eye className="mr-2 h-4 w-4" />Receipt</Button>}
                   {isOpen && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void cancelDraft(draft)} className="text-amber-700">Cancel</Button>}
                   {(status === 'draft' || status === 'cancelled') && <Button type="button" size="icon" variant="outline" aria-label="Delete draft" disabled={busy} onClick={() => void removeDraft(draft)} className="text-red-500 hover:border-red-500 hover:bg-red-500 hover:text-white"><Trash2 className="h-4 w-4" /></Button>}
                 </div>
               </article>;
             })}</div>}
            {visiblePurchaseDrafts.length > draftLimit && <div className="border-t border-gray-100 py-3 text-center"><Button type="button" variant="outline" size="sm" onClick={() => setDraftLimit((limit) => limit + 6)}>Show more drafts ({visiblePurchaseDrafts.length - draftLimit} left)</Button></div>}
          </div>
        </section>}

        {purchaseViewTab === 'editor' && (activePurchaseDraftId ? <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="border-b border-gray-100 bg-gradient-to-br from-gray-50 to-white px-5 py-6 sm:px-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-black text-white shadow-sm"><Truck className="h-5 w-5" /></span>
                <div>
                  <h2 className="text-lg font-bold text-gray-900">Edit purchase draft</h2>
                  <p className="mt-1 max-w-xl text-sm text-gray-500">Adjust lines and details, then submit for review or finalize to add the stock.</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {activePurchaseDraft && <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${draftStatusClass[draftStatusOf(activePurchaseDraft.status)]}`}>{draftStatusLabel[draftStatusOf(activePurchaseDraft.status)]}</span>}
                {purchaseLines.length > 0 && <div className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-right shadow-sm"><p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Receipt cost</p><p className="text-lg font-bold tabular-nums text-gray-900">{money(purchaseTotalCost)}</p></div>}
                <Button type="button" variant="ghost" size="sm" onClick={closeDraftEditor} className="h-8 text-gray-600">Close</Button>
              </div>
            </div>
          </div>

          <div className="border-b border-gray-100 bg-white px-5 py-4 sm:px-8">
            <ol className="flex items-center gap-2 sm:gap-3">
              {PURCHASE_STEPS.map((entry, index) => {
                const isCurrent = purchaseActiveStep === entry.step;
                const isComplete = purchaseActiveStep > entry.step;
                const canOpen = entry.step <= purchaseActiveStep || purchaseLines.length > 0;
                return (
                  <React.Fragment key={entry.step}>
                    {index > 0 && <span className={`h-0.5 flex-1 rounded-full ${purchaseActiveStep > index ? 'bg-emerald-500' : 'bg-gray-200'}`} />}
                    <button
                      type="button"
                      disabled={!canOpen}
                      aria-current={isCurrent ? 'step' : undefined}
                      title={entry.hint}
                      onClick={() => setPurchaseStep(entry.step)}
                      className="flex items-center gap-2 rounded-lg text-left transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold transition-colors ${isCurrent ? 'bg-black text-white shadow-sm' : isComplete ? 'bg-emerald-600 text-white' : 'border border-gray-300 bg-white text-gray-400'}`}>{isComplete ? <Check className="h-4 w-4" /> : entry.step}</span>
                      <span className={`hidden text-sm font-semibold sm:block ${isCurrent ? 'text-gray-900' : isComplete ? 'text-emerald-700' : 'text-gray-500'}`}>{entry.label}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </ol>
            <p className="mt-3 text-xs text-gray-500"><span className="font-semibold text-gray-700">Step {purchaseActiveStep} of {PURCHASE_STEPS.length} · {PURCHASE_STEPS[purchaseActiveStep - 1].label}.</span> {PURCHASE_STEPS[purchaseActiveStep - 1].hint}</p>
          </div>

          <div className="p-5 sm:p-8">
            {activePurchaseDraft && <div className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-gray-100 bg-gray-50 px-4 py-3 text-sm"><Store className="h-4 w-4 text-gray-400" /><span className="text-gray-500">Vendor:</span><strong className="font-semibold text-gray-900">{activePurchaseDraft.vendorName || 'Vendor not recorded'}</strong>{activePurchaseDraft.reference && <span className="text-gray-500">· {activePurchaseDraft.reference}</span>}</div>}
            {purchaseActiveStep === 1 && <div className="space-y-5">
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,220px)] lg:items-start">
                <div className="space-y-1.5">
                  <Label htmlFor="purchaseProduct">Search products</Label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <Input id="purchaseProduct" value={purchaseProductSearch} onFocus={() => setPurchasePickerOpen(true)} onChange={(event) => { setPurchaseProductSearch(event.target.value); setPurchaseProductId(''); setPurchaseQuantities({}); setPurchasePickerOpen(true); }} placeholder="Type a product name… or pick by picture below" autoComplete="off" className="h-11 pl-9" />
                  </div>
                  {purchasePickerOpen && <div className="mt-2 rounded-xl border border-gray-200 bg-white shadow-lg">
                    <p className="border-b border-gray-100 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{purchaseProductSearch.trim() ? `Matches for "${purchaseProductSearch.trim()}"` : 'Browse products'} - click a picture to select it</p>
                    <div className="max-h-80 overflow-y-auto p-2">
                      {matchingPurchaseProducts.length
                        ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {matchingPurchaseProducts.map((product) => {
                              const disabled = !product.variants?.length || product.status === 'inactive';
                              return <button key={product.id} type="button" disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => { setPurchaseProductId(product.id); setPurchaseProductSearch(product.name); setPurchasePickerOpen(false); setPurchaseQuantities({}); const currentCost = latestPurchaseCosts[product.id] ?? product.costPrice; setPurchaseUnitCost(currentCost === undefined || currentCost === null || !Number.isFinite(Number(currentCost)) ? '' : String(currentCost)); }} className="flex flex-col items-stretch gap-1.5 rounded-lg border border-gray-100 p-2 text-center transition-colors hover:border-gray-300 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40">
                                <span className="flex h-20 w-full items-center justify-center overflow-hidden rounded-md border border-gray-100 bg-gray-50">{product.imageUrl ? <img src={product.imageUrl} alt="product" className="h-full w-full object-cover" /> : <Box className="h-6 w-6 text-gray-300" />}</span>
                                <span className="min-w-0 space-y-0.5">
                                  <span className="block w-full truncate text-xs font-medium text-gray-800">{product.name}</span>
                                  <span className="block w-full truncate text-[10px] text-gray-400">{product.category || 'Uncategorized'}</span>
                                </span>
                              </button>;
                            })}
                          </div>
                        : <p className="px-3 py-6 text-center text-sm text-gray-500">No products found.</p>}
                    </div>
                  </div>}
                  {purchaseProduct && <div className="flex items-center gap-2 pt-1"><span className="flex h-8 w-7 shrink-0 items-center justify-center overflow-hidden rounded border border-gray-100 bg-gray-50">{purchaseProduct.imageUrl ? <img src={purchaseProduct.imageUrl} alt="" className="h-full w-full object-cover" /> : <Box className="h-3.5 w-3.5 text-gray-300" />}</span><p className="text-xs font-medium text-emerald-700">Selected: {purchaseProduct.name}</p></div>}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="purchaseUnitCost">Unit cost per variation (₦)</Label>
                  <Input id="purchaseUnitCost" type="number" min="0" step="0.01" value={purchaseUnitCost} onChange={(event) => setPurchaseUnitCost(event.target.value)} className="h-11" />
                </div>
              </div>

              {purchaseProduct?.variants?.length ? <div className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <p className="text-sm font-semibold text-gray-800">Enter the quantities received for each variation</p>
                  <p className="text-xs text-gray-500">Leave a variation at 0 to skip it</p>
                </div>
                <div className="overflow-hidden rounded-xl border border-gray-200">
                  {purchaseProduct.variants.map((variant, index) => {
                    const quantity = Math.floor(Number(purchaseQuantities[variant.id]) || 0);
                    const cost = Number(purchaseUnitCost) || 0;
                    const hasQuantity = quantity > 0;
                    return <div key={variant.id} className={`flex flex-wrap items-center gap-3 p-3 transition-colors ${index > 0 ? 'border-t border-gray-100' : ''} ${hasQuantity ? 'bg-emerald-50/50' : ''}`}>
                      <img src={variant.imageUrl || purchaseProduct.imageUrl} alt={getVariantLabel(variant, purchaseProduct.variationAttributes)} className="h-14 w-12 shrink-0 rounded-lg border border-gray-100 bg-gray-50 object-cover" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-gray-900">{getVariantLabel(variant, purchaseProduct.variationAttributes)}</p>
                        <p className="text-xs text-gray-500">{variant.stock} currently on hand</p>
                      </div>
                      {hasQuantity && <span className="text-sm font-semibold tabular-nums text-emerald-700">{money(quantity * cost)}</span>}
                      <div className="flex items-center gap-2">
                        <Label htmlFor={`purchase-quantity-${variant.id}`} className="text-xs font-medium text-gray-500">Qty</Label>
                        <Input id={`purchase-quantity-${variant.id}`} type="number" min="0" step="1" value={purchaseQuantities[variant.id] ?? ''} onChange={(event) => setPurchaseQuantities((current) => ({ ...current, [variant.id]: event.target.value }))} placeholder="0" className="h-10 w-24 text-center" />
                      </div>
                    </div>;
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-gray-500">Added lines are priced at the unit cost above.</p>
                  <Button type="button" variant="outline" onClick={addPurchaseLines} className="h-11"><Plus className="mr-2 h-4 w-4" />Add quantities to purchase</Button>
                </div>
              </div> : purchaseProduct ? <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">Configure variation lines before receiving stock for this item.</p> : <div className="rounded-xl border border-dashed border-gray-300 px-4 py-8 text-center"><p className="text-sm font-medium text-gray-700">Pick a product to begin</p><p className="mt-1 text-xs text-gray-500">Search above, set the unit cost, then enter the quantities that arrived.</p></div>}
            </div>}

            {purchaseActiveStep === 2 && <div className="space-y-5">
              {purchaseLines.length === 0 ? <div className="rounded-xl border border-dashed border-gray-300 px-4 py-8 text-center"><p className="text-sm font-medium text-gray-700">No stock added yet</p><p className="mt-1 text-xs text-gray-500">Add products and quantities in the first step.</p></div> : <>
                <div className="space-y-2">
                  {purchaseLines.map((line, index) => {
                    const product = products.find((entry) => entry.id === line.productId);
                    const variant = product?.variants?.find((entry) => entry.id === line.variantId);
                    const image = variant?.imageUrl || product?.imageUrl;
                    return <div key={`${line.productId}-${line.variantId}-${index}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
                      {image ? <img src={image} alt={line.productName} className="h-14 w-12 shrink-0 rounded-lg border border-gray-100 bg-gray-50 object-cover" /> : <span className="flex h-14 w-12 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-xs text-gray-400">SKU</span>}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-gray-900">{line.productName}</p>
                        <p className="truncate text-xs text-gray-500">{line.variantLabel || 'Variation'}</p>
                      </div>
                      <div className="w-20">
                        <Label htmlFor={`review-qty-${index}`} className="text-[11px] font-medium uppercase text-gray-400">Qty</Label>
                        <Input id={`review-qty-${index}`} type="number" min="0" step="1" defaultValue={line.quantity} onChange={(event) => updatePurchaseLine(index, { quantity: Math.max(0, Math.floor(Number(event.target.value) || 0)) })} className="mt-0.5 h-9 w-20 text-center" />
                      </div>
                      <div className="w-28">
                        <Label htmlFor={`review-unit-${index}`} className="text-[11px] font-medium uppercase text-gray-400">Unit cost</Label>
                        <Input id={`review-unit-${index}`} type="number" min="0" step="0.01" inputMode="decimal" defaultValue={line.unitCost} onChange={(event) => updatePurchaseLine(index, { unitCost: Math.max(0, Number(event.target.value) || 0) })} className="mt-0.5 h-9 w-28 text-right" />
                      </div>
                      <div className="w-28 text-right"><p className="text-[11px] font-medium uppercase text-gray-400">Line total</p><p className="text-sm font-bold tabular-nums text-gray-900">{money(line.unitCost * line.quantity)}</p></div>
                      <Button type="button" size="icon" variant="ghost" aria-label="Remove purchase SKU" onClick={() => setPurchaseLines((current) => current.filter((_, lineIndex) => lineIndex !== index))} className="text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></Button>
                    </div>;
                  })}
                </div>
                <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                  <div className="flex items-center justify-between text-sm text-gray-600"><span>{purchaseLines.length} SKU line{purchaseLines.length === 1 ? '' : 's'} · {purchaseUnitCount} unit{purchaseUnitCount === 1 ? '' : 's'}</span><span className="tabular-nums">{money(purchaseTotalCost)}</span></div>
                  <div className="mt-3 flex items-center justify-between border-t border-gray-200 pt-3 text-base font-bold text-gray-900"><span>Receipt cost</span><span className="tabular-nums">{money(purchaseTotalCost)}</span></div>
                </div>
              </>}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button type="button" variant="outline" onClick={() => setPurchaseStep(1)} className="h-11"><ArrowLeft className="mr-2 h-4 w-4" />Back to products</Button>
                <div className="flex items-center gap-3">
                  {!purchaseLinesValid && purchaseLines.length > 0 && <span className="text-xs text-amber-700">Each line needs a quantity of at least 1 and a valid unit cost.</span>}
                  <Button type="button" disabled={!purchaseLinesValid} onClick={() => setPurchaseStep(3)} className="h-11 bg-black text-white hover:bg-gray-800">Continue to details<ArrowRight className="ml-2 h-4 w-4" /></Button>
                </div>
              </div>
            </div>}

            {purchaseActiveStep === 3 && <form onSubmit={(event) => { event.preventDefault(); void submitActiveDraft(); }} className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5"><Label htmlFor="purchaseLocation">Receiving location</Label><select id="purchaseLocation" value={purchaseLocationId} onChange={(event) => setPurchaseLocationId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm" required><option value="">Select location</option>{activeLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></div>
                <div className="space-y-1.5"><Label htmlFor="purchaseVendor">Vendor</Label><select id="purchaseVendor" value={purchaseVendorId} onChange={(event) => setPurchaseVendorId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm" required><option value="">Select vendor</option>{vendors.filter((vendor) => vendor.status !== 'inactive').map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}</select></div>
                <div className="space-y-1.5"><Label htmlFor="purchaseReference">Invoice / reference</Label><Input id="purchaseReference" value={purchaseReference} onChange={(event) => setPurchaseReference(event.target.value)} placeholder="Invoice number" className="h-11" /></div>
                <div className="space-y-1.5"><Label htmlFor="purchaseNotes">Notes</Label><Input id="purchaseNotes" value={purchaseNotes} onChange={(event) => setPurchaseNotes(event.target.value)} placeholder="Optional notes" className="h-11" /></div>
              </div>
              <p className="text-xs text-gray-500">Saving keeps this as a draft, submitting requests a manager review, and finalizing adds the stock immediately.</p>
              {vendors.length === 0 && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">Add a vendor in the Vendors section before receiving stock so purchases can be tracked.</p>}
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                <div className="flex items-center justify-between text-sm text-gray-600"><span>{purchaseLines.length} SKU line{purchaseLines.length === 1 ? '' : 's'} · {purchaseUnitCount} unit{purchaseUnitCount === 1 ? '' : 's'}</span><span className="tabular-nums">{money(purchaseTotalCost)}</span></div>
                <div className="mt-3 flex items-center justify-between border-t border-gray-200 pt-3 text-base font-bold text-gray-900"><span>Receipt cost</span><span className="tabular-nums">{money(purchaseTotalCost)}</span></div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button type="button" variant="outline" onClick={() => setPurchaseStep(2)} className="h-11"><ArrowLeft className="mr-2 h-4 w-4" />Back to lines</Button>
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" variant="outline" disabled={busy || vendors.length === 0 || !purchaseLinesValid || !purchaseLocationId} onClick={() => void submitActiveDraft()}
 className="h-11"><Check className="mr-2 h-4 w-4" />Submit for review</Button>
                  <Button type="button" disabled={busy || vendors.length === 0 || !purchaseLinesValid || !purchaseLocationId} onClick={() => void finalizeActiveDraft()}
 className="h-11 bg-black text-white hover:bg-gray-800"><Truck className="mr-2 h-4 w-4" />{busy ? 'Receiving...' : 'Finalize & receive stock'}</Button>
                </div>
              </div>
            </form>}
          </div>
        </section> : <section className="rounded-2xl border border-dashed border-gray-300 bg-white px-6 py-14 text-center">
          <Truck className="mx-auto h-8 w-8 text-gray-300" />
          <p className="mt-3 text-sm font-semibold text-gray-700">No draft open</p>
          <p className="mt-1 text-xs text-gray-500">Open a draft from the Drafts tab, or start a new one here.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button type="button" variant="outline" onClick={() => setPurchaseViewTab('drafts')}>Browse drafts</Button>
            <Button type="button" className="bg-black text-white hover:bg-gray-800" onClick={() => { setNewDraftVendorId(vendors.find((vendor) => vendor.status !== 'inactive')?.id || ''); setNewDraftDialogOpen(true); }}><Plus className="mr-2 h-4 w-4" />New draft</Button>
          </div>
        </section>)}

        {purchaseViewTab === 'history' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-lg font-bold text-gray-900">Purchase history</h2><p className="mt-1 text-sm text-gray-500">Received quantities and supplier costs are retained for reference.</p></div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <Input aria-label="Search purchase history" value={purchaseHistorySearch} onChange={(event) => { setPurchaseHistorySearch(event.target.value); setHistoryLimit(6); }} placeholder="Search vendor, reference, staff…" className="h-10 w-full pl-9 sm:w-56" />
              </div>
              <select aria-label="Filter purchase history" value={purchaseHistoryStatus} onChange={(event) => { setPurchaseHistoryStatus(event.target.value as typeof purchaseHistoryStatus); setHistoryLimit(6); }} className="h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 shadow-sm">
                <option value="all">All receipts</option>
                <option value="received">Received</option>
                <option value="reversed">Reversed</option>
              </select>
            </div>
          </div>
          {pagedPurchaseHistory.length === 0 ? <div className="py-8 text-center"><p className="text-sm text-gray-500">{recentPurchases.length === 0 ? 'No purchases have been recorded.' : 'No receipts match the current search or filter.'}</p>{recentPurchases.length > 0 && <Button type="button" variant="outline" size="sm" onClick={() => { setPurchaseHistorySearch(''); setPurchaseHistoryStatus('all'); setHistoryLimit(6); }} className="mt-3">Clear filters</Button>}</div> : <div className="divide-y divide-gray-100">{pagedPurchaseHistory.map((purchase) => <article key={purchase.id} className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="min-w-0"><p className="font-semibold text-gray-900">{purchase.vendorName || purchase.supplier || 'Vendor not recorded'}{purchase.reference ? ` · ${purchase.reference}` : ''}{purchase.status === 'reversed' && <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">Reversed</span>}</p><p className="mt-1 text-xs text-gray-500">{dateValue(purchase.receivedAt).toLocaleString()} · {(purchase.items || []).length} product lines · Received by {staffNameFor(purchase.receivedBy, purchase.receivedByName)}</p>{purchase.status === 'reversed' && <p className="mt-1 text-xs text-red-700">Reversed by {staffNameFor(purchase.reversedBy, purchase.reversedByName)}</p>}{purchase.updatedBy && <p className="mt-1 text-xs text-gray-500">Last edited by {staffNameFor(purchase.updatedBy, purchase.updatedByName)}</p>}</div><div className="flex items-center gap-3"><p className="font-semibold tabular-nums">{money(purchase.totalCost)}</p><Button type="button" variant="outline" size="sm" onClick={() => setRecordDialog({ kind: 'purchase', record: purchase })}><Eye className="mr-2 h-4 w-4" />View</Button></div></article>)}</div>}
          {filteredPurchaseHistory.length > historyLimit && <div className="border-t border-gray-100 pt-3 text-center"><Button type="button" variant="outline" size="sm" onClick={() => setHistoryLimit((limit) => limit + 6)}>Show more receipts ({filteredPurchaseHistory.length - historyLimit} left)</Button></div>}
        </section>}
      </div>}

{
  isManager && activeTab === 'staff' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
    <div className="mb-4"><h2 className="text-lg font-bold text-gray-900">Staff access</h2><p className="mt-1 text-sm text-gray-500">Accounts must sign up or log in once before you can assign a role.</p></div>
    <form onSubmit={assignStaffRole} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px_auto] sm:items-end">
      <div className="space-y-1"><Label htmlFor="staffEmail">Staff account email</Label><Input id="staffEmail" type="email" value={staffEmail} onChange={(event) => setStaffEmail(event.target.value)} placeholder="attendant@example.com" required /></div>
      <div className="space-y-1"><Label htmlFor="staffRole">Role</Label><select id="staffRole" value={staffRole} onChange={(event) => { setStaffRole(event.target.value as typeof staffRole); if (event.target.value === 'customer') { setStaffCanSell(false); setStaffCanApproveOrders(false); setStaffCanSplitOrders(false); } else { setStaffCanApproveOrders(true); setStaffCanSplitOrders(false); } }}
 className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="attendant">Store attendant</option><option value="manager">Manager</option><option value="customer">Remove staff access</option></select></div>
      <Button type="submit" disabled={busy} className="h-10 bg-black text-white hover:bg-gray-800">Update access</Button>
      <div className="grid gap-2 sm:col-span-3">
        <label className={`flex items-center gap-2 text-sm ${staffRole === 'customer' ? 'cursor-not-allowed text-gray-400' : 'cursor-pointer text-gray-700'}`}><input type="checkbox" className="h-4 w-4 accent-black" disabled={staffRole === 'customer'} checked={staffRole !== 'customer' && staffCanSell} onChange={(event) => setStaffCanSell(event.target.checked)} /><Banknote className="h-4 w-4" /><span>Can make sales at the POS</span></label>
        <label className={`flex items-center gap-2 text-sm ${staffRole === 'customer' ? 'cursor-not-allowed text-gray-400' : 'cursor-pointer text-gray-700'}`}><input type="checkbox" className="h-4 w-4 accent-black" disabled={staffRole === 'customer'} checked={staffRole !== 'customer' && staffCanApproveOrders} onChange={(event) => setStaffCanApproveOrders(event.target.checked)} /><Check className="h-4 w-4" /><span>Can approve online orders</span></label>
        <label className={`flex items-center gap-2 text-sm ${staffRole === 'customer' ? 'cursor-not-allowed text-gray-400' : 'cursor-pointer text-gray-700'}`}><input type="checkbox" className="h-4 w-4 accent-black" disabled={staffRole === 'customer'} checked={staffRole !== 'customer' && staffCanSplitOrders} onChange={(event) => setStaffCanSplitOrders(event.target.checked)} /><Store className="h-4 w-4" /><span>Can split orders across locations</span></label>
      </div>
    </form>
    <div className="mt-6 border-t border-gray-100 pt-5"><h3 className="text-sm font-semibold text-gray-900">Granted staff access</h3>{staffRows.length === 0 ? <p className="py-4 text-sm text-gray-500">No staff accounts have access yet.</p> : <div className="mt-2 divide-y divide-gray-100">{staffRows.map((staff) => <div key={staff.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="break-all text-sm font-medium text-gray-900">{staff.email || staff.id}</p><p className="mt-0.5 text-xs capitalize text-gray-500">{staff.role || 'staff'}{staff.canSell ? ' · POS enabled' : ''}{staff.canApproveOrders ? ' · approvals enabled' : ''}{staff.canSplitOrders ? ' · splits enabled' : ''}</p></div><Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void revokeStaff(staff)}>Revoke access</Button></div>)}</div>}</div>
  </section>
}

{
  isManager && activeTab === 'vendors' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-lg font-bold text-gray-900">Vendors</h2><p className="mt-1 text-sm text-gray-500">Suppliers you buy stock from. Every purchase receipt is attributed to one vendor.</p></div>
      <Button type="button" onClick={() => openVendorDialog(null)} className="bg-black text-white hover:bg-gray-800"><Store className="mr-2 h-4 w-4" />Add vendor</Button>
    </div>
    {vendors.length === 0 ? <p className="rounded-lg border border-dashed border-gray-300 px-4 py-10 text-center text-sm text-gray-500">No vendors yet. Add one to start tracking purchases.</p> : (
      <div className="divide-y divide-gray-100">
        {vendors.map((vendor) => {
          const stats = vendorStats.get(vendor.id);
          const vendorPurchases = recentPurchases.filter((purchase) => purchase.vendorId === vendor.id || (!purchase.vendorId && String(purchase.vendorName || purchase.supplier || '').trim().toLowerCase() === vendor.name.trim().toLowerCase()));
          return <article key={vendor.id} className="py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-gray-900">{vendor.name}{vendor.status === 'inactive' && <span className="ml-2 rounded-full border border-gray-200 bg-gray-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-gray-500">Inactive</span>}</p>
                <p className="mt-1 text-xs text-gray-500">{[vendor.contactName, vendor.phone, vendor.email].filter(Boolean).join(' · ') || 'No contact details'}</p>
                {vendor.address && <p className="mt-1 text-xs text-gray-500">{vendor.address}</p>}
              </div>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => void toggleVendorStatus(vendor)} className="border-gray-200 text-gray-700">{vendor.status === 'inactive' ? 'Activate' : 'Deactivate'}</Button>
                <Button type="button" size="icon" variant="outline" aria-label={`Edit ${vendor.name}`} onClick={() => openVendorDialog(vendor)} className="border-gray-200 text-gray-600 hover:text-black"><Pencil className="h-4 w-4" /></Button>
                <Button type="button" size="icon" variant="outline" aria-label={`Delete ${vendor.name}`} onClick={() => void deleteVendor(vendor)} className="border-gray-200 text-red-500 hover:bg-red-500 hover:text-white hover:border-red-500"><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-gray-600">
              <span><strong className="font-semibold text-gray-900">{stats ? money(stats.totalCost) : money(0)}</strong> purchased</span>
              <span><strong className="font-semibold text-gray-900">{stats?.receipts || 0}</strong> receipts</span>
              <span><strong className="font-semibold text-gray-900">{stats?.units || 0}</strong> units</span>
              <span>Last purchase {stats?.lastReceivedAt ? dateValue(stats.lastReceivedAt).toLocaleDateString() : '—'}</span>
            </div>
            {vendorPurchases.length > 0 && <div className="mt-3 space-y-1 border-l-2 border-gray-100 pl-3">{vendorPurchases.slice(0, 4).map((purchase) => <p key={purchase.id} className="text-xs text-gray-500"><span className="font-medium text-gray-700">{dateValue(purchase.receivedAt).toLocaleDateString()}</span> · {money(purchase.totalCost)}{purchase.reference ? ` · ${purchase.reference}` : ''}</p>)}{vendorPurchases.length > 4 && <p className="text-xs text-gray-400">+{vendorPurchases.length - 4} more receipts</p>}</div>}
          </article>;
        })}
      </div>
    )}
  </section>
}

      <Dialog open={vendorDialogOpen} onOpenChange={setVendorDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>{editingVendor ? 'Edit vendor' : 'Add vendor'}</DialogTitle><DialogDescription>Vendors are used to attribute purchase receipts and report what you spend with each supplier.</DialogDescription></DialogHeader>
          <form onSubmit={saveVendor} className="space-y-3">
            <div className="space-y-1"><Label htmlFor="vendorName">Vendor name</Label><Input id="vendorName" value={vendorForm.name} onChange={(event) => setVendorForm((form) => ({ ...form, name: event.target.value }))} placeholder="e.g. Lagos Textiles Ltd" required /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="vendorContact">Contact person</Label><Input id="vendorContact" value={vendorForm.contactName} onChange={(event) => setVendorForm((form) => ({ ...form, contactName: event.target.value }))} /></div>
              <div className="space-y-1"><Label htmlFor="vendorPhone">Phone</Label><Input id="vendorPhone" value={vendorForm.phone} onChange={(event) => setVendorForm((form) => ({ ...form, phone: event.target.value }))} /></div>
            </div>
            <div className="space-y-1"><Label htmlFor="vendorEmail">Email</Label><Input id="vendorEmail" type="email" value={vendorForm.email} onChange={(event) => setVendorForm((form) => ({ ...form, email: event.target.value }))} /></div>
            <div className="space-y-1"><Label htmlFor="vendorAddress">Address</Label><Input id="vendorAddress" value={vendorForm.address} onChange={(event) => setVendorForm((form) => ({ ...form, address: event.target.value }))} /></div>
            <div className="space-y-1"><Label htmlFor="vendorNotes">Notes</Label><Input id="vendorNotes" value={vendorForm.notes} onChange={(event) => setVendorForm((form) => ({ ...form, notes: event.target.value }))} placeholder="What they supply, lead times, etc." /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setVendorDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? 'Saving...' : editingVendor ? 'Save vendor' : 'Add vendor'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={newDraftDialogOpen} onOpenChange={setNewDraftDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New purchase draft</DialogTitle>
            <DialogDescription>Pick the vendor this purchase is from. You can add stock and save the draft, then submit it for a manager to review and finalize.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="newDraftVendor">Vendor</Label>
            <select id="newDraftVendor" value={newDraftVendorId} onChange={(event) => setNewDraftVendorId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm">
              <option value="">Select vendor</option>
              {vendors.filter((vendor) => vendor.status !== 'inactive').map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
            </select>
            <div className="space-y-1">
              <Label htmlFor="newDraftLocation">Receiving location</Label>
              <select id="newDraftLocation" value={newDraftLocationId} onChange={(event) => setNewDraftLocationId(event.target.value)} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm">
                <option value="">Select location</option>
                {activeLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
              </select>
              {activeLocations.length === 0 && <p className="text-xs text-amber-700">Create a store location before receiving stock.</p>}
            </div>
            {vendors.length === 0 && <p className="text-xs text-amber-700">Add a vendor first in the Vendors section before starting a draft.</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setNewDraftDialogOpen(false)}>Cancel</Button>
            <Button type="button" disabled={busy || !newDraftVendorId || (!newDraftLocationId && !defaultLocationId)} onClick={() => void startNewDraft()}
 className="bg-black text-white hover:bg-gray-800">{busy ? 'Starting...' : 'Start draft'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editingPendingOrder} onOpenChange={(open) => { if (!open) setEditingPendingOrder(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Adjust order #{editingPendingOrder?.id.slice(-8).toUpperCase()}</DialogTitle>
            <DialogDescription>After agreeing changes with the customer, reduce quantities or enter zero to remove a line. Current stock is checked again when you save.</DialogDescription>
          </DialogHeader>
          {editingPendingOrder && <div className="space-y-4">
            <div className="space-y-2">
              {(editingPendingOrder.items || []).map((item: any, index: number) => {
                const currentProduct = products.find((product) => product.id === item.productId);
                const currentVariant = currentProduct?.variants?.find((variant) => variant.id === item.variantId);
                const available = currentVariant?.stock ?? 0;
                const quantity = orderEditQuantities[index] || 0;
                const short = quantity > available;
                return <div key={`${item.productId}-${item.variantId}-${index}`} className={`flex items-center gap-3 rounded-lg border p-3 ${short ? 'border-amber-300 bg-amber-50/50' : 'border-gray-200'}`}>
                  <img src={item.imageUrl || currentVariant?.imageUrl || currentProduct?.imageUrl || '/placeholder.png'} alt={item.name} className="h-14 w-12 shrink-0 rounded object-cover" />
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-gray-900">{item.name}</p><p className="text-xs text-gray-500">{item.variantLabel || 'Standard'} · {money(Number(item.price || 0))} each · {available} currently available</p>{short && <p className="mt-1 text-xs font-semibold text-amber-800">Reduce to available stock or remove this line.</p>}</div>
                  <div className="w-20 shrink-0"><Label htmlFor={`order-quantity-${index}`} className="sr-only">Quantity for {item.name}</Label><Input id={`order-quantity-${index}`} aria-label={`Quantity for ${item.name}`} type="number" min="0" max={item.quantity} step="1" value={quantity} onChange={(event) => setOrderEditQuantities((current) => current.map((value, lineIndex) => lineIndex === index ? Math.min(Number(item.quantity), Math.max(0, Math.floor(Number(event.target.value) || 0))) : value))} /></div>
                </div>;
              })}
            </div>
            <div className="rounded-lg bg-gray-50 p-3 text-sm">
              <div className="flex justify-between"><span>Revised total</span><strong>{money(orderEditTotal)}</strong></div>
              {editOrderWasPaid && <div className="mt-2 flex justify-between text-amber-800"><span>Refund to send</span><strong>{money(orderEditRefundPreview)}</strong></div>}
              {editOrderWasPaid && <p className="mt-2 text-xs text-gray-500">Send the refund outside the app, then record it on the pending order before approval.</p>}
            </div>
          </div>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setEditingPendingOrder(null)}>Cancel</Button>
            <Button type="button" disabled={busy || orderEditQuantities.every((quantity) => quantity <= 0)} onClick={() => void saveOrderRevision()}>{busy ? 'Saving changes...' : 'Save adjusted order'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!splitOrder} onOpenChange={(open) => { if (!open) { setSplitOrder(null); setSplitAllocations([]); } }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader><DialogTitle>Split order #{splitOrder?.id.slice(-8).toUpperCase()}</DialogTitle><DialogDescription>Enter how many units of each item come from each location. A line can only be split when you have split permission.</DialogDescription></DialogHeader>
          {splitOrder && <div className="space-y-4">
            {(splitOrder.items || []).map((item: any, itemIndex: number) => {
              const allocation = splitAllocations.find((entry) => entry.itemIndex === itemIndex);
              const allocated = allocation?.lines.reduce((sum, line) => sum + line.quantity, 0) || 0;
              const required = Number(item.quantity) || 0;
              return <div key={`${item.productId}-${item.variantId}-${itemIndex}`} className={`rounded-lg border p-3 ${allocated === required ? 'border-gray-200' : 'border-amber-300 bg-amber-50/40'}`}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold text-gray-900">{item.name} <span className="font-normal text-gray-500">{item.variantLabel || ''}</span></p><p className="text-xs text-gray-600">{allocated} / {required} allocated</p></div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {activeLocations.map((location) => {
                    const quantity = allocation?.lines.find((line) => line.locationId === location.id)?.quantity || 0;
                    const available = splitStockFor(location.id, item.productId, item.variantId);
                    return <label key={location.id} className="flex items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-xs"><span className="min-w-0 flex-1"><span className="block truncate font-medium text-gray-800">{location.name}</span><span className="text-gray-500">{available} available</span></span><Input type="number" min="0" max={available} value={quantity} onChange={(event) => updateSplitQuantity(itemIndex, location.id, Number(event.target.value))} className="h-9 w-20 text-center" aria-label={`${item.name} quantity from ${location.name}`} /></label>;
                  })}
                </div>
              </div>;
            })}
            {activeLocations.length === 0 && <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">Create an active store location before splitting an order.</p>}
          </div>}
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => { setSplitOrder(null); setSplitAllocations([]); }}>Cancel</Button><Button type="button" disabled={busy || activeLocations.length === 0} onClick={() => void submitSplitOrder()} className="bg-emerald-700 text-white hover:bg-emerald-800">{busy ? 'Approving...' : 'Approve split order'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!recordDialog} onOpenChange={(open) => { if (!open) setRecordDialog(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{recordDialog?.kind === 'order' ? `Order #${recordDialog.record.id.slice(-8).toUpperCase()}` : recordDialog?.kind === 'sale' ? `Sale #${recordDialog.record.id.slice(-8).toUpperCase()}` : `Purchase #${recordDialog?.record.id.slice(-8).toUpperCase()}`}</DialogTitle><DialogDescription>Record details and item images.</DialogDescription></DialogHeader>
          {recordDialog && <div className="space-y-4 text-sm">
            <div className="grid gap-2 rounded-lg bg-gray-50 p-4 sm:grid-cols-2">
              <p><span className="text-gray-500">Date:</span> {dateValue(recordDialog.record.createdAt || recordDialog.record.receivedAt).toLocaleString()}</p>
              {recordDialog.kind === 'order' && <><p><span className="text-gray-500">Customer:</span> {recordDialog.record.customerName || 'Not provided'}</p><p><span className="text-gray-500">Business:</span> {recordDialog.record.businessName || '—'}</p><p><span className="text-gray-500">Phone:</span> {recordDialog.record.phoneNumber || '—'}</p><p><span className="text-gray-500">Email:</span> {recordDialog.record.email || '—'}</p><p><span className="text-gray-500">Payment:</span> {recordDialog.record.paymentAccountName || 'Bank transfer'}</p><p><span className="text-gray-500">Status:</span> {recordDialog.record.status || 'pending'}</p>{recordDialog.record.originalTotal != null && <p>Original total: {money(recordDialog.record.originalTotal)}</p>}<p className="font-semibold">Adjusted total: {money(recordDialog.record.total)}</p>{Number(recordDialog.record.refundPaid || 0) > 0 && <p>Refund sent: {money(recordDialog.record.refundPaid)}</p>}{Number(recordDialog.record.refundDue || 0) > 0 && <p className="font-semibold text-amber-800">Refund due: {money(recordDialog.record.refundDue)}</p>}</>}
              {recordDialog.kind === 'sale' && <><p><span className="text-gray-500">Customer:</span> {recordDialog.record.customerName || 'Walk-in'}</p><p><span className="text-gray-500">Recorded by:</span> {staffNameFor(recordDialog.record.completedBy, recordDialog.record.completedByName)}</p>{recordDialog.record.lastReturnedBy && <p><span className="text-gray-500">Last return recorded by:</span> {staffNameFor(recordDialog.record.lastReturnedBy, recordDialog.record.lastReturnedByName)}</p>}<p><span className="text-gray-500">Payment:</span> {recordDialog.record.paymentAccountName || recordDialog.record.paymentMethod || '—'}</p><p><span className="text-gray-500">Status:</span> {recordDialog.record.status || 'completed'}</p><p>Catalog subtotal: {money(recordDialog.record.subtotal ?? recordDialog.record.total)}</p><p>Discount: {money(recordDialog.record.discountTotal || 0)}</p><p>Surcharge: {money(recordDialog.record.surchargeTotal || 0)}</p><p className="sm:col-span-2"><span className="text-gray-500">Adjustment reason:</span> {recordDialog.record.adjustmentReason || '—'}</p><p className="font-semibold">Net total: {money(recordDialog.record.total)}</p><p>Returned: {money(recordDialog.record.returnedTotal || 0)}</p><p>Cost: {recordDialog.record.costTotal == null ? 'Not recorded' : money(recordDialog.record.costTotal)}</p><p>Gross profit: {recordDialog.record.margin == null ? 'Not recorded' : money(recordDialog.record.margin)}</p></>}
              {recordDialog.kind === 'purchase' && <><p><span className="text-gray-500">Vendor:</span> {recordDialog.record.vendorName || recordDialog.record.supplier || '—'}</p><p><span className="text-gray-500">Reference:</span> {recordDialog.record.reference || '—'}</p><p><span className="text-gray-500">Received by:</span> {staffNameFor(recordDialog.record.receivedBy, recordDialog.record.receivedByName)}</p>{recordDialog.record.reversedBy && <p><span className="text-gray-500">Reversed by:</span> {staffNameFor(recordDialog.record.reversedBy, recordDialog.record.reversedByName)}</p>}{recordDialog.record.updatedBy && <p><span className="text-gray-500">Last edited by:</span> {staffNameFor(recordDialog.record.updatedBy, recordDialog.record.updatedByName)}</p>}<p><span className="text-gray-500">Status:</span> {recordDialog.record.status || 'received'}</p><p className="font-semibold">Total cost: {money(recordDialog.record.totalCost)}</p><p className="sm:col-span-2"><span className="text-gray-500">Notes:</span> {recordDialog.record.notes || '—'}</p></>}
            </div>
            <div className="space-y-2"><h3 className="font-semibold text-gray-900">Items</h3>{(recordDialog.record.items || []).map((item: any, index: number) => { const product = products.find((entry) => entry.id === item.productId); const variant = product?.variants?.find((entry) => entry.id === item.variantId); const image = item.imageUrl || variant?.imageUrl || product?.imageUrl; return <div key={`${item.productId || item.productName}-${index}`} className="flex min-w-0 items-center gap-3 rounded-lg border border-gray-200 p-3"><div className="h-16 w-14 shrink-0 overflow-hidden rounded-md bg-gray-100">{image ? <img src={image} alt={item.name || item.productName || 'Item'} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><PackageCheck className="h-5 w-5 text-gray-300" /></div>}</div><div className="min-w-0 flex-1"><p className="break-words font-medium text-gray-900">{item.name || item.productName}</p><p className="mt-1 text-xs text-gray-500">{item.variantLabel || item.variationLabel || 'Standard'} · Qty {item.quantity}{item.price != null ? ` · Sale ${money(Number(item.price) * Number(item.quantity))}` : item.unitCost != null ? ` · Unit cost ${money(item.unitCost)}` : ''}{recordDialog.kind === 'sale' && item.unitCost != null ? ` · Cost ${money(Number(item.unitCost) * Number(item.quantity))}` : ''}</p></div></div>; })}</div>
          </div>}
          <DialogFooter className="flex-wrap">{recordDialog?.kind === 'purchase' && recordDialog.record.status !== 'reversed' && <><Button type="button" variant="outline" disabled={busy} onClick={() => openPurchaseEditor(recordDialog.record)}><Pencil className="mr-2 h-4 w-4" />Edit receipt</Button><Button type="button" variant="outline" disabled={busy} onClick={() => void handleReversePurchase(recordDialog.record)} className="text-red-700 hover:text-red-800"><RotateCcw className="mr-2 h-4 w-4" />Reverse purchase</Button></>}<Button type="button" variant="outline" onClick={() => setRecordDialog(null)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editingPurchase} onOpenChange={(open) => { if (!open) { setEditingPurchase(null); setPurchaseEditDraft(null); } }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>Edit purchase receipt</DialogTitle><DialogDescription>Correct quantities, unit costs, vendor, or reference. Inventory will be adjusted by the difference. The edit is blocked if it would make stock negative.</DialogDescription></DialogHeader>
          {purchaseEditDraft && <form onSubmit={savePurchaseEdit} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="editPurchaseVendor">Vendor</Label><select id="editPurchaseVendor" required value={purchaseEditDraft.vendorId} onChange={(event) => setPurchaseEditDraft((current) => current ? { ...current, vendorId: event.target.value } : current)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="">Select vendor</option>{vendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}</select></div>
              <div className="space-y-1"><Label htmlFor="editPurchaseReference">Invoice / reference</Label><Input id="editPurchaseReference" value={purchaseEditDraft.reference} onChange={(event) => setPurchaseEditDraft((current) => current ? { ...current, reference: event.target.value } : current)} /></div>
            </div>
            <div className="space-y-2"><h3 className="text-sm font-semibold">Received items</h3>{purchaseEditDraft.items.map((item, index) => <div key={`${item.productId}-${item.variantId}-${index}`} className="grid items-end gap-3 rounded-lg border border-gray-200 p-3 sm:grid-cols-[minmax(0,1fr)_110px_150px_auto]"><div className="min-w-0"><p className="truncate text-sm font-medium">{item.productName}</p><p className="text-xs text-gray-500">{item.variantLabel || 'Variation'}</p></div><div className="space-y-1"><Label htmlFor={`purchase-edit-qty-${index}`}>Quantity</Label><Input id={`purchase-edit-qty-${index}`} type="number" min="1" step="1" value={item.quantity} onChange={(event) => setPurchaseEditDraft((current) => current ? { ...current, items: current.items.map((line, lineIndex) => lineIndex === index ? { ...line, quantity: Number(event.target.value) } : line) } : current)} required /></div><div className="space-y-1"><Label htmlFor={`purchase-edit-cost-${index}`}>Unit cost (₦)</Label><Input id={`purchase-edit-cost-${index}`} type="number" min="0" step="0.01" value={item.unitCost} onChange={(event) => setPurchaseEditDraft((current) => current ? { ...current, items: current.items.map((line, lineIndex) => lineIndex === index ? { ...line, unitCost: Number(event.target.value) } : line) } : current)} required /></div><Button type="button" variant="ghost" size="icon" aria-label={`Remove ${item.productName}`} onClick={() => setPurchaseEditDraft((current) => current ? { ...current, items: current.items.filter((_, lineIndex) => lineIndex !== index) } : current)}><Trash2 className="h-4 w-4 text-red-600" /></Button></div>)}</div>
            <div className="space-y-1"><Label htmlFor="editPurchaseNotes">Notes</Label><Input id="editPurchaseNotes" value={purchaseEditDraft.notes} onChange={(event) => setPurchaseEditDraft((current) => current ? { ...current, notes: event.target.value } : current)} /></div>
            <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => { setEditingPurchase(null); setPurchaseEditDraft(null); }}>Cancel</Button><Button type="submit" disabled={busy || purchaseEditDraft.items.length === 0}>{busy ? 'Saving…' : 'Save receipt changes'}</Button></DialogFooter>
          </form>}
        </DialogContent>
      </Dialog>

      <Dialog open={!!returnSaleRecord} onOpenChange={(open) => { if (!open) setReturnSaleRecord(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>Return items from sale #{returnSaleRecord?.id.slice(-8).toUpperCase()}</DialogTitle><DialogDescription>Enter the quantity being returned for each item. Stock and sale cost are adjusted when you confirm.</DialogDescription></DialogHeader>
          {returnSaleRecord && <div className="space-y-4">
            <div className="space-y-2">{(returnSaleRecord.items || []).map((item: any, index: number) => {
              const returnedBefore = (returnSaleRecord.returnedItems || []).filter((line: any) => line.originalIndex === index).reduce((sum: number, line: any) => sum + Number(line.quantity || 0), 0);
              const remaining = Math.max(0, Number(item.quantity || 0) - returnedBefore);
              return <div key={`${item.productId}-${index}`} className="flex items-center gap-3 rounded-lg border border-gray-200 p-3"><img src={item.imageUrl || '/placeholder.png'} alt={item.name} className="h-14 w-12 shrink-0 rounded object-cover" /><div className="min-w-0 flex-1"><p className="text-sm font-medium">{item.name}</p><p className="text-xs text-gray-500">{item.variantLabel || 'Standard'} · {remaining} available to return</p></div><Input aria-label={`Return quantity for ${item.name}`} type="text" inputMode="numeric" value={returnQuantities[index] ?? ''} onChange={(event) => setReturnQuantities((current) => current.map((quantity, lineIndex) => lineIndex === index ? event.target.value.replace(/[^0-9]/g, '') : quantity))} className="w-24" /></div>;
            })}</div>
            <div className="space-y-1"><Label htmlFor="returnReason">Return reason</Label><Input id="returnReason" value={returnReason} onChange={(event) => setReturnReason(event.target.value)} placeholder="Reason for the return" required /></div>
            <p className="text-sm font-semibold">Return value: {money(returnQuantities.reduce((sum, quantity, index) => sum + Number(returnSaleRecord.items?.[index]?.price || 0) * (Number(quantity) || 0), 0))}</p>
          </div>}
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setReturnSaleRecord(null)}>Cancel</Button><Button type="button" disabled={busy} onClick={() => void submitSaleReturn()}><RotateCcw className="mr-2 h-4 w-4" />{busy ? 'Recording…' : 'Record return'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

{
  isManager && activeTab === 'reports' && <section className="space-y-5" aria-label="Sales by items report">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-lg font-bold text-gray-900">Sales by items</h2><p className="mt-1 text-sm text-gray-500">Units sold and returned per product for the selected period. Total is what remains after returns.</p></div>
      <Button type="button" variant="outline" onClick={exportItemReport} disabled={reportRows.length === 0}><Download className="mr-2 h-4 w-4" />Export CSV</Button>
    </div>

    <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-end gap-3">
        {renderDateRangeFilter('report')}
        <div className="space-y-1"><Label htmlFor="reportSource" className="text-xs text-gray-500">Sale channel</Label><select id="reportSource" value={reportSource} onChange={(event) => setReportSource(event.target.value as 'all' | 'manual' | 'online_order')} className="h-10 min-w-40 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black"><option value="all">All sales</option><option value="manual">Walk-in (POS)</option><option value="online_order">Online orders</option></select></div>
        <div className="space-y-1"><Label htmlFor="reportCategory" className="text-xs text-gray-500">Category</Label><select id="reportCategory" value={reportCategory} onChange={(event) => setReportCategory(event.target.value)} className="h-10 min-w-40 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black"><option value="all">All categories</option>{reportCategories.map((category) => <option key={category} value={category}>{category}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="reportSearch" className="text-xs text-gray-500">Search</Label><Input id="reportSearch" value={reportSearch} onChange={(event) => setReportSearch(event.target.value)} placeholder="Product or category" className="w-52" /></div>
      </div>
    </div>

    {reportRows.length === 0 ? <p className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-12 text-center text-sm text-gray-500">No items sold in this period for the chosen filters.</p> : (
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="max-h-[620px] overflow-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="sticky top-0 z-10 bg-white">
              <tr className="border-b text-xs uppercase text-gray-500">
                <th className="py-3 pl-5 pr-4">Product</th>
                <th className="py-3 pr-4 text-right">Sales</th>
                <th className="py-3 pr-4 text-right">Return</th>
                <th className="py-3 pr-5 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {reportRows.map((row) => {
                const netUnits = Math.max(0, row.unitsSold - row.unitsReturned);
                return (
                  <tr key={row.productId} className="align-top">
                    <td className="py-3 pl-5 pr-4">
                      <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-gray-100 bg-gray-50">{row.imageUrl ? <img src={row.imageUrl} alt="" className="h-full w-full object-cover" /> : <Box className="h-4 w-4 text-gray-300" />}</div>
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900">{row.name}</p>
                          <p className="text-xs text-gray-500">{row.category || 'Uncategorised'} · {row.saleCount} {row.saleCount === 1 ? 'sale' : 'sales'}</p>
                          {row.variants.length > 0 && <p className="mt-1 text-xs text-gray-500">{row.variants.map((variant) => `${variant.label} ×${variant.units}`).join(' · ')}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-right"><span className="font-semibold tabular-nums text-gray-900">{row.unitsSold.toLocaleString()}</span></td>
                    <td className="py-3 pr-4 text-right tabular-nums">{row.unitsReturned > 0 ? <span className="font-semibold text-red-600">−{row.unitsReturned.toLocaleString()}</span> : <span className="text-gray-400">—</span>}</td>
                    <td className="py-3 pr-5 text-right"><span className={`font-semibold tabular-nums ${netUnits > 0 ? 'text-gray-900' : 'text-gray-400'}`}>{netUnits.toLocaleString()}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    )}
  </section>
}

{
  isManager && activeTab === 'sales' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-bold text-gray-900">Sales ledger</h2><p className="mt-1 text-sm text-gray-500">Completed sales are listed here; returns remain visible for an audit trail.</p></div><div className="flex flex-wrap items-end gap-2">{renderDateRangeFilter('sales')}<Button type="button" variant="outline" onClick={exportSales} className="self-end"><Download className="mr-2 h-4 w-4" />Export CSV</Button></div></div>
    <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <div className="rounded-lg border border-gray-200 p-4"><p className="text-xs font-semibold uppercase text-gray-500">Net sales revenue</p><p className="mt-2 text-2xl font-extrabold text-gray-900">{money(dashboardRevenue)}</p><p className="mt-1 text-xs text-gray-500">{dashboardSales.length} sales in selected period</p></div>
      <div className="rounded-lg border border-gray-200 p-4"><p className="text-xs font-semibold uppercase text-gray-500">Cost of goods sold</p><p className="mt-2 text-2xl font-extrabold text-gray-900">{money(dashboardCost)}</p><p className="mt-1 text-xs text-gray-500">From recorded purchase costs</p></div>
      <div className="rounded-lg border border-gray-200 p-4"><p className="text-xs font-semibold uppercase text-gray-500">Gross profit</p><p className={`mt-2 text-2xl font-extrabold ${dashboardGrossProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{money(dashboardGrossProfit)}</p></div>
      <div className="rounded-lg border border-gray-200 p-4"><p className="text-xs font-semibold uppercase text-gray-500">Payment mix</p>{tenderBreakdown.length === 0 ? <p className="mt-2 text-sm text-gray-500">No completed sales.</p> : <div className="mt-2 space-y-1">{tenderBreakdown.map(([label, entry]) => <div key={label} className="flex items-center justify-between gap-3 text-xs"><span className="truncate text-gray-600">{label}</span><span className="shrink-0 font-semibold text-gray-900">{money(entry.total)}</span></div>)}</div>}</div>
    </div>
    {filteredSales.length === 0 ? <p className="py-6 text-sm text-gray-500">No sales match this date range.</p> : <div className="max-h-[560px] overflow-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="sticky top-0 bg-white"><tr className="border-b text-xs uppercase text-gray-500"><th className="py-3 pr-4">Sale</th><th className="py-3 pr-4">Date</th><th className="py-3 pr-4">Source / payment</th><th className="py-3 pr-4 text-right">Total</th><th className="py-3 pr-4 text-right">Cost</th><th className="py-3 pr-4 text-right">Margin</th><th className="py-3 pr-2">Status</th><th className="py-3 text-right">Actions</th></tr></thead><tbody className="divide-y divide-gray-100">{filteredSales.map((sale) => {
      const tenderLabel = describeTender(sale.paymentMethod, findBankAccount(bankAccounts, sale.paymentAccountId));
      const hasCost = sale.costTotal !== undefined && sale.costTotal !== null;
      const marginValue = Number(sale.margin ?? (Number(sale.total || 0) - Number(sale.costTotal || 0)));
      const returnable = sale.status === 'completed' || sale.status === 'partially_returned';
      return <tr key={sale.id}><td className="py-3 pr-4"><div className="font-medium">#{sale.id.slice(-8).toUpperCase()}</div>{sale.customerName && <div className="mt-1 text-xs text-gray-500">{sale.customerName}</div>}</td><td className="py-3 pr-4 text-gray-600">{dateValue(sale.createdAt).toLocaleString()}</td><td className="py-3 pr-4"><div className="text-gray-700">{sale.source === 'manual' ? 'Walk-in' : 'Online'}</div><div className="mt-0.5 text-xs text-gray-500">{sale.paymentAccountName || tenderLabel}</div></td><td className="py-3 pr-4 text-right font-semibold tabular-nums">{money(sale.total)}</td><td className="py-3 pr-4 text-right tabular-nums text-gray-600">{hasCost ? money(sale.costTotal) : <span className="text-gray-400">—</span>}</td><td className="py-3 pr-4 text-right">{hasCost ? <div className={marginValue >= 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>{money(marginValue)}</div> : <span className="text-gray-400">—</span>}</td><td className="py-3 pr-2"><span className={sale.status === 'completed' ? 'text-emerald-700' : 'text-amber-700'}>{sale.status === 'completed' ? 'Completed' : sale.status === 'partially_returned' ? 'Partial return' : sale.status === 'returned' ? 'Returned' : sale.status}</span></td><td className="py-3 text-right"><div className="flex justify-end gap-2"><Button type="button" size="sm" variant="outline" onClick={() => setRecordDialog({ kind: 'sale', record: sale })}><Eye className="h-4 w-4" /><span className="sr-only">View sale</span></Button>{returnable && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleReverseSale(sale)}><RotateCcw className="mr-2 h-3.5 w-3.5" />Return</Button>}</div></td></tr>;
    })}</tbody></table></div>}
    <section className="mt-7 border-t border-gray-100 pt-5">
      <div className="mb-3"><h3 className="font-bold text-gray-900">Return audit</h3><p className="mt-1 text-xs text-gray-500">Returns recorded during the selected date range, including the staff member who processed each one.</p></div>
      {filteredReturns.length === 0 ? <p className="py-4 text-sm text-gray-500">No returns match this date range.</p> : <div className="divide-y divide-gray-100">{filteredReturns.map((entry) => <article key={entry.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"><div><p className="font-medium text-gray-900">Sale #{String(entry.saleId || '').slice(-8).toUpperCase()} · {money(entry.total)}</p><p className="mt-1 text-xs text-gray-600">{dateValue(entry.createdAt).toLocaleString()} · Recorded by {staffNameFor(entry.returnedBy, entry.returnedByName)}</p><p className="mt-1 text-xs text-gray-500">{entry.reason || 'No reason recorded'}</p></div></article>)}</div>}
    </section>
  </section>
}
    </div >
  );
};
