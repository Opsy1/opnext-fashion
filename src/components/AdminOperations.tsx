import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Minus, PackageCheck, Plus, RotateCcw, Search, Trash2, Truck, Pencil, Store, Landmark, Banknote } from 'lucide-react';
import { toast } from 'sonner';
import { db, functions } from '../lib/firebase';
import { Product } from '../types';
import { createManualSale, PaymentMethod, reverseSale, SaleLineInput } from '../lib/sales';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { PurchaseLine, receivePurchase } from '../lib/purchases';
import { latestUnitCostByProduct } from '../lib/costing';
import { getVariantLabel } from '../lib/products';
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
  operatorId: string;
  isManager: boolean;
  canSell?: boolean;
  activeTab: 'overview' | 'orders' | 'inventory' | 'purchases' | 'sales' | 'pos' | 'payments' | 'staff' | 'vendors' | 'customers' | 'reports' | 'settings';
  onInventoryChanged: () => void;
  onPurchaseCostsChange?: (costs: Record<string, number>) => void;
}

const money = (value: number) => `₦${Number(value || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateValue = (value: any) => value?.toDate ? value.toDate() : new Date(value || 0);
const emptyVendorForm = { name: '', contactName: '', phone: '', email: '', address: '', notes: '' };

export const AdminOperations: React.FC<AdminOperationsProps> = ({ products, operatorId, isManager, canSell = false, activeTab, onInventoryChanged, onPurchaseCostsChange }) => {
  const [orders, setOrders] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [paymentDetails, setPaymentDetails] = useState<StorePaymentSettings>(emptyPaymentSettings);
  const [customerName, setCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [manualLines, setManualLines] = useState<SaleLineInput[]>([]);
  const [posSearch, setPosSearch] = useState('');
  const [posProduct, setPosProduct] = useState<Product | null>(null);
  const [posVariantId, setPosVariantId] = useState('');
  const [posQuantity, setPosQuantity] = useState(1);
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<'attendant' | 'manager' | 'customer'>('attendant');
  const [staffCanSell, setStaffCanSell] = useState(false);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [vendorDialogOpen, setVendorDialogOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState<Vendor | null>(null);
  const [vendorForm, setVendorForm] = useState(emptyVendorForm);
  const [purchaseRows, setPurchaseRows] = useState<any[]>([]);
  const [purchaseProductId, setPurchaseProductId] = useState('');
  const [purchaseVariantId, setPurchaseVariantId] = useState('');
  const [purchaseQuantity, setPurchaseQuantity] = useState(1);
  const [purchaseUnitCost, setPurchaseUnitCost] = useState(0);
  const [purchaseLines, setPurchaseLines] = useState<PurchaseLine[]>([]);
  const [purchaseVendorId, setPurchaseVendorId] = useState('');
  const [purchaseReference, setPurchaseReference] = useState('');
  const [purchaseNotes, setPurchaseNotes] = useState('');

  const bankAccounts = useMemo(() => normalizeBankAccounts(paymentDetails), [paymentDetails]);
  const manualTotal = manualLines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  const purchaseProduct = products.find((product) => product.id === purchaseProductId);
  const purchaseVariant = purchaseProduct?.variants?.find((variant) => variant.id === purchaseVariantId);
  const purchaseTotalCost = purchaseLines.reduce((sum, line) => sum + line.unitCost * line.quantity, 0);
  const recentPurchases = [...purchaseRows].sort((a, b) => dateValue(b.receivedAt).getTime() - dateValue(a.receivedAt).getTime());
  const pendingOrders = orders
    .filter((order) => order.status === 'pending')
    .sort((a, b) => dateValue(b.createdAt).getTime() - dateValue(a.createdAt).getTime());
  const recentSales = useMemo(
    () => [...sales].sort((a, b) => dateValue(b.createdAt).getTime() - dateValue(a.createdAt).getTime()),
    [sales],
  );
  const completedSales = sales.filter((sale) => sale.status === 'completed');
  const today = new Date();
  const todaySales = completedSales.filter((sale) => {
    const date = dateValue(sale.createdAt);
    return date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  });
  const todayRevenue = todaySales.reduce((sum, sale) => sum + Number(sale.total || 0), 0);
  const lifetimeRevenue = completedSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0);
  const lifetimeCost = completedSales.reduce((sum, sale) => sum + Number(sale.costTotal || 0), 0);
  const lifetimeMargin = completedSales.reduce((sum, sale) => sum + Number(sale.margin ?? (Number(sale.total || 0) - Number(sale.costTotal || 0))), 0);
  const tenderBreakdown = useMemo(() => {
    const breakdown = new Map<string, { total: number; count: number }>();
    for (const sale of completedSales) {
      const key = describeTender(sale.paymentMethod, findBankAccount(bankAccounts, sale.paymentAccountId));
      const entry = breakdown.get(key) || { total: 0, count: 0 };
      entry.total += Number(sale.total || 0);
      entry.count += 1;
      breakdown.set(key, entry);
    }
    return [...breakdown.entries()].sort((left, right) => right[1].total - left[1].total);
  }, [completedSales, bankAccounts]);
  const vendorStats = useMemo(() => {
    const stats = new Map<string, { totalCost: number; receipts: number; units: number; lastReceivedAt: any }>();
    const byName = new Map<string, string>();
    for (const vendor of vendors) byName.set(String(vendor.name || '').trim().toLowerCase(), vendor.id);
    for (const purchase of purchaseRows) {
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

  const refresh = async () => {
    setLoading(true);
    try {
      const orderSnapshot = await getDocs(collection(db, 'orders'));
      setOrders(orderSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));

      // Attendants need the bank list to run the POS, and store settings are
      // readable by any signed-in account.
      const settingsSnapshot = await getDoc(doc(db, 'storeSettings', 'payment'));
      if (settingsSnapshot.exists()) setPaymentDetails({ ...emptyPaymentSettings, ...settingsSnapshot.data() } as StorePaymentSettings);

      if (isManager) {
        const [salesSnapshot, purchasesSnapshot, vendorsSnapshot] = await Promise.all([
          getDocs(collection(db, 'sales')),
          getDocs(collection(db, 'purchases')),
          getDocs(collection(db, 'vendors')),
        ]);
        setSales(salesSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        setPurchaseRows(purchasesSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        setVendors(vendorsSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() } as Vendor)));
      } else {
        setSales([]);
        setPurchaseRows([]);
        setVendors([]);
      }
    } catch (error) {
      console.error('Failed to load sales operations:', error);
      toast.error('Could not load order and sales records. Check Firestore permissions.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, [isManager]);

  useEffect(() => {
    onPurchaseCostsChange?.(latestUnitCostByProduct(purchaseRows));
  }, [purchaseRows, onPurchaseCostsChange]);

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

  const saveBankAccounts = async (nextAccounts: BankAccount[]) => {
    const primary = nextAccounts[0];
    const nextDetails = {
      ...paymentDetails,
      bankAccounts: nextAccounts,
      bankName: primary?.bankName || '',
      accountName: primary?.accountName || '',
      accountNumber: primary?.accountNumber || '',
    };
    setPaymentDetails(nextDetails);
    try {
      await setDoc(doc(db, 'storeSettings', 'payment'), nextDetails, { merge: true });
      toast.success('Payment accounts saved.');
    } catch (error) {
      console.error('Failed to save bank accounts:', error);
      toast.error(error instanceof Error ? error.message : 'Could not save bank accounts.');
    }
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
    try {
      const assignRole = httpsCallable(functions, 'setStaffRole');
      await assignRole({ email: staffEmail, role: staffRole, canSell: staffRole !== 'customer' && staffCanSell });
      setStaffEmail('');
      toast.success(`Role updated for ${staffEmail}. They may need to sign in again.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this account role.');
    }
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

  const addPurchaseLine = () => {
    if (!purchaseProduct) {
      toast.error('Choose a product first.');
      return;
    }
    if (!purchaseProduct.variants?.length) {
      toast.error('Configure variation lines before receiving stock for this item.');
      return;
    }
    if (!purchaseVariant) {
      toast.error('Choose the exact variation line being received.');
      return;
    }
    if (purchaseQuantity < 1 || !Number.isFinite(purchaseUnitCost) || purchaseUnitCost < 0) {
      toast.error('Enter a valid quantity and unit cost.');
      return;
    }

    setPurchaseLines((current) => [...current, {
      productId: purchaseProduct.id,
      productName: purchaseProduct.name,
      variantId: purchaseVariant?.id || null,
      variantLabel: purchaseVariant ? getVariantLabel(purchaseVariant, purchaseProduct.variationAttributes) : null,
      variantAttributes: purchaseVariant?.attributes || {},
      quantity: Math.floor(purchaseQuantity),
      unitCost: purchaseUnitCost,
    }]);
    setPurchaseProductId('');
    setPurchaseVariantId('');
    setPurchaseQuantity(1);
    setPurchaseUnitCost(0);
  };

  const submitPurchase = async (event: React.FormEvent) => {
    event.preventDefault();
    if (purchaseLines.length === 0) {
      toast.error('Add at least one SKU to the purchase receipt.');
      return;
    }
    const vendor = vendors.find((entry) => entry.id === purchaseVendorId);
    if (!vendor) {
      toast.error('Choose the vendor this purchase came from.');
      return;
    }
    setBusy(true);
    try {
      const purchaseId = await receivePurchase(purchaseLines, vendor.id, vendor.name, purchaseReference, purchaseNotes, operatorId);
      setPurchaseLines([]);
      setPurchaseVendorId('');
      setPurchaseReference('');
      setPurchaseNotes('');
      await refresh();
      await onInventoryChanged();
      toast.success(`Purchase ${purchaseId.slice(-8).toUpperCase()} received from ${vendor.name} and stock updated.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not receive this purchase.');
    } finally {
      setBusy(false);
    }
  };

  const addManualLine = () => {
    const product = posProduct;
    const variant = product?.variants?.find((entry) => entry.id === posVariantId);
    const lineQuantity = posQuantity;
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
    const stock = variant?.stock ?? product.stock ?? 0;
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
    setPosQuantity(1);
  };

  const changeCartQuantity = (lineIndex: number, amount: number) => {
    const line = manualLines[lineIndex];
    if (!line) return;
    const product = products.find((entry) => entry.id === line.productId);
    const stock = product?.variants?.find((variant) => variant.id === line.variantId)?.stock ?? product?.stock ?? 0;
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
    if (paymentMethod === 'bank_transfer' && !paymentAccountId) {
      toast.error('Choose which bank account received this transfer.');
      return;
    }
    setBusy(true);
    try {
      await createManualSale(manualLines, paymentMethod, paymentMethod === 'cash' ? null : paymentAccountId, customerName);
      setManualLines([]);
      setCustomerName('');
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
      await httpsCallable(functions, 'completeOrder')({ orderId, paymentConfirmed: true });
      await refresh();
      onInventoryChanged();
      toast.success('Order approved, sale recorded, and sent to packing.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not complete this order.');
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

  const updateFulfillment = async (orderId: string, status: 'dispatched' | 'delivered') => {
    setBusy(true);
    try {
      await httpsCallable(functions, 'updateOrderFulfillment')({ orderId, status });
      await refresh();
      toast.success(status === 'dispatched' ? 'Order marked as dispatched.' : 'Order marked as delivered.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update fulfillment.');
    } finally {
      setBusy(false);
    }
  };

  const handleReverseSale = async (sale: any) => {
    const reason = window.prompt('Return / reversal reason:');
    if (!reason?.trim()) return;
    if (!window.confirm(`Reverse sale ${sale.id.slice(-8).toUpperCase()} and restore its inventory?`)) return;
    setBusy(true);
    try {
      await reverseSale(sale.id, reason, operatorId);
      await refresh();
      onInventoryChanged();
      toast.success('Sale reversed and stock restored.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not reverse this sale.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      {isManager && activeTab === 'overview' && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Sales summary">
        <div className="rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Today's revenue</p><p className="mt-2 text-2xl font-bold text-gray-900">{money(todayRevenue)}</p><p className="mt-1 text-xs text-gray-500">{todaySales.length} completed sales</p></div>
        <div className="rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Lifetime revenue</p><p className="mt-2 text-2xl font-bold text-gray-900">{money(lifetimeRevenue)}</p><p className="mt-1 text-xs text-gray-500">Reversed sales excluded</p></div>
        <div className="rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Orders awaiting review</p><p className="mt-2 text-2xl font-bold text-amber-700">{pendingOrders.length}</p><p className="mt-1 text-xs text-gray-500">Payment and stock confirmation</p></div>
        <div className="rounded-lg border border-gray-200 bg-white p-4"><p className="text-xs font-semibold uppercase text-gray-500">Sales reversed</p><p className="mt-2 text-2xl font-bold text-gray-900">{sales.filter((sale) => sale.status === 'reversed').length}</p><p className="mt-1 text-xs text-gray-500">Recorded in the audit ledger</p></div>
      </section>}

      {isManager && activeTab === 'payments' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-4">
          <h2 className="text-lg font-bold text-gray-900">Payment methods and bank account</h2>
          <p className="mt-1 text-sm text-gray-500">Choose which tenders are available for walk-in sales. Bank details are shown to online customers.</p>
        </div>
        <div className="mb-6 flex flex-wrap gap-3">
          {(['cash', 'bank_transfer'] as PaymentMethod[]).map((method) => {
            const enabled = paymentDetails.enabledPaymentMethods.includes(method);
            return <label key={method} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-4 text-sm font-medium ${enabled ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-gray-200 text-gray-600'}`}><input type="checkbox" checked={enabled} onChange={() => void savePaymentMethods(enabled ? paymentDetails.enabledPaymentMethods.filter((entry) => entry !== method) : [...paymentDetails.enabledPaymentMethods, method])} className="h-4 w-4 accent-emerald-700" />{method === 'cash' ? 'Cash' : 'Bank transfer'}</label>;
          })}
        </div>
        {paymentDetails.enabledPaymentMethods.length === 0 && <p className="mb-4 text-sm text-amber-700">Enable at least one payment method before recording a walk-in sale.</p>}
        <div className="space-y-3">
          {bankAccounts.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 px-4 py-6 text-center text-sm text-gray-500">No bank accounts yet. Add the account customers should transfer into.</p>
          ) : bankAccounts.map((account) => (
            <div key={account.id} className="grid gap-3 rounded-lg border border-gray-200 p-4 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
              <div className="space-y-1"><Label htmlFor={`bankName-${account.id}`}>Bank</Label><Input id={`bankName-${account.id}`} value={account.bankName} onChange={(event) => void saveBankAccounts(bankAccounts.map((entry) => entry.id === account.id ? { ...entry, bankName: event.target.value } : entry))} placeholder="e.g. GTBank" /></div>
              <div className="space-y-1"><Label htmlFor={`accountName-${account.id}`}>Account name</Label><Input id={`accountName-${account.id}`} value={account.accountName} onChange={(event) => void saveBankAccounts(bankAccounts.map((entry) => entry.id === account.id ? { ...entry, accountName: event.target.value } : entry))} placeholder="Opnext Style" /></div>
              <div className="space-y-1"><Label htmlFor={`accountNumber-${account.id}`}>Account number</Label><Input id={`accountNumber-${account.id}`} value={account.accountNumber} onChange={(event) => void saveBankAccounts(bankAccounts.map((entry) => entry.id === account.id ? { ...entry, accountNumber: event.target.value } : entry))} placeholder="0123456789" /></div>
              <div className="flex gap-2 sm:pb-0.5">
                <Button type="button" variant="outline" size="sm" onClick={() => void saveBankAccounts(bankAccounts.map((entry) => entry.id === account.id ? { ...entry, enabled: !entry.enabled } : entry))} className={account.enabled ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100' : 'border-gray-200 text-gray-600'}>{account.enabled ? 'Enabled' : 'Disabled'}</Button>
                <Button type="button" variant="outline" size="icon" aria-label={`Remove ${account.bankName || 'bank account'}`} disabled={bankAccounts.length === 1} onClick={() => void saveBankAccounts(bankAccounts.filter((entry) => entry.id !== account.id))} className="border-gray-200 text-red-500 hover:bg-red-500 hover:text-white hover:border-red-500"><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          ))}
          <Button type="button" variant="outline" onClick={() => void saveBankAccounts([...bankAccounts, { id: newBankAccountId(), bankName: '', accountName: '', accountNumber: '', enabled: true }])} className="border-gray-200 text-gray-700"><Landmark className="mr-2 h-4 w-4" />Add bank account</Button>
          {paymentDetails.enabledPaymentMethods.includes('bank_transfer') && enabledBankAccounts(bankAccounts).length === 0 && <p className="text-sm text-amber-700">Add and enable at least one bank account so customers and staff can select where the money went.</p>}
        </div>
      </section>}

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
                  <div>
                    <p className="font-semibold text-gray-900">Order #{order.id.slice(-8).toUpperCase()}</p>
                    <p className="mt-1 text-xs text-gray-500">{dateValue(order.createdAt).toLocaleString()} · {order.email || order.userId || 'Customer'} · Bank transfer</p>
                  </div>
                  <p className="font-bold text-gray-900">{isManager ? money(order.total) : 'Amount hidden'}</p>
                </div>
                <ul className="mt-3 space-y-1 text-sm text-gray-600">
                  {(order.items || []).map((item: any, index: number) => <li key={`${order.id}-${index}`}>{item.quantity} × {item.name}{item.variantLabel ? ` (${item.variantLabel})` : ''}{isManager ? ` · ${money(item.price * item.quantity)}` : ''}</li>)}
                </ul>
                <p className="mt-2 text-xs font-medium capitalize text-gray-500">Payment status: {String(order.paymentStatus || 'awaiting confirmation').replace('_', ' ')}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button disabled={busy} onClick={() => void confirmOrder(order.id)} className="bg-emerald-700 text-white hover:bg-emerald-800"><PackageCheck className="mr-2 h-4 w-4" />Confirm payment & approve</Button>
                  <Button disabled={busy} variant="outline" onClick={() => void cancelOrder(order.id)}>Cancel request</Button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>}

      {activeTab === 'orders' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-5"><h2 className="text-lg font-bold text-gray-900">Orders being fulfilled</h2><p className="mt-1 text-sm text-gray-500">Pack approved orders, then record dispatch and delivery.</p></div>
        {orders.filter((order) => order.status === 'processing').length === 0 ? <p className="py-5 text-sm text-gray-500">No orders are currently being fulfilled.</p> : <div className="divide-y divide-gray-100">{orders.filter((order) => order.status === 'processing').map((order) => <article key={order.id} className="flex flex-wrap items-center justify-between gap-4 py-4"><div><p className="font-semibold text-gray-900">Order #{order.id.slice(-8).toUpperCase()}</p><p className="mt-1 text-xs capitalize text-gray-500">{order.fulfillmentStatus || 'packing'} · {(order.items || []).map((item: any) => `${item.quantity} × ${item.name}${item.variantLabel ? ` (${item.variantLabel})` : ''}`).join(', ')}</p></div><div className="flex gap-2">{order.fulfillmentStatus !== 'dispatched' && order.fulfillmentStatus !== 'delivered' && <Button disabled={busy} onClick={() => void updateFulfillment(order.id, 'dispatched')}><Truck className="mr-2 h-4 w-4" />Mark dispatched</Button>}{order.fulfillmentStatus === 'dispatched' && <Button disabled={busy} onClick={() => void updateFulfillment(order.id, 'delivered')}>Mark delivered</Button>}</div></article>)}</div>}
      </section>}

      {canSell && activeTab === 'pos' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div><h2 className="text-lg font-bold text-gray-900">Walk-in sale</h2><p className="mt-1 text-sm text-gray-500">Select items and variants, then complete payment at the counter.</p></div>
          <div className="relative w-full sm:w-72"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" /><Input value={posSearch} onChange={(event) => setPosSearch(event.target.value)} placeholder="Search products" className="pl-9" /></div>
        </div>
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="order-2 grid content-start grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:order-1">
            {products.filter((product) => product.status !== 'inactive' && (product.name.toLowerCase().includes(posSearch.toLowerCase()) || product.category.toLowerCase().includes(posSearch.toLowerCase()))).map((product) => {
              const inStock = product.status !== 'inactive' && !!product.variants?.length && product.variants.some((variant) => variant.stock > 0);
              return <button key={product.id} type="button" disabled={!inStock} onClick={() => { setPosProduct(product); setPosVariantId(''); setPosQuantity(1); }} className="overflow-hidden rounded-lg border border-gray-200 bg-white text-left transition-colors hover:border-gray-500 disabled:cursor-not-allowed disabled:opacity-50">
                <div className="aspect-[4/3] bg-gray-100"><img src={product.imageUrl} alt={product.name} className="h-full w-full object-cover" /></div>
                <div className="p-3"><p className="line-clamp-2 min-h-10 text-sm font-semibold text-gray-900">{product.name}</p><div className="mt-2 flex items-center justify-between gap-2"><span className="text-sm font-bold">{money(product.price)}</span><span className="text-xs text-gray-500">{product.variants?.length ? `${product.variants.reduce((sum, variant) => sum + variant.stock, 0)} left` : 'Variation setup needed'}</span></div></div>
              </button>;
            })}
          </div>

          <aside className="order-1 flex flex-col rounded-lg border border-gray-200 bg-gray-50 p-4 xl:order-2 xl:sticky xl:top-4 xl:h-[calc(100vh-7rem)] xl:rounded-none xl:border-0 xl:bg-transparent xl:p-0 xl:pl-5">
            <div className="shrink-0 border-b border-gray-200 pb-4">
              <div className="mb-3 flex items-center justify-between"><h3 className="font-bold text-gray-900">Sale cart</h3><span className="text-sm text-gray-500">{manualLines.reduce((sum, line) => sum + line.quantity, 0)} items</span></div>
              <form onSubmit={submitManualSale} className="space-y-3">
                <div className="space-y-1"><Label htmlFor="customerName">Customer (optional)</Label><Input id="customerName" value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Customer name" /></div>
                <div className="space-y-1"><Label htmlFor="paymentMethod">Payment method</Label><select id="paymentMethod" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as PaymentMethod)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">{paymentDetails.enabledPaymentMethods.map((method) => <option key={method} value={method}>{method === 'cash' ? 'Cash' : 'Bank transfer'}</option>)}</select></div>
                {paymentMethod === 'bank_transfer' && <div className="space-y-1"><Label htmlFor="posPaymentAccount">Paid into</Label><select id="posPaymentAccount" value={paymentAccountId} onChange={(event) => setPaymentAccountId(event.target.value)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">{enabledBankAccounts(bankAccounts).length === 0 ? <option value="">No bank account configured</option> : enabledBankAccounts(bankAccounts).map((account) => <option key={account.id} value={account.id}>{account.bankName} · {account.accountNumber}</option>)}</select></div>}
                <div className="flex items-center justify-between text-lg font-bold"><span>Total</span><span>{money(manualTotal)}</span></div>
                <Button type="submit" disabled={busy || manualLines.length === 0 || paymentDetails.enabledPaymentMethods.length === 0 || (paymentMethod === 'bank_transfer' && !paymentAccountId)} className="h-11 w-full bg-black text-white hover:bg-gray-800">{busy ? 'Saving sale...' : 'Complete sale'}</Button>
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
          {posProduct && <div className="grid gap-5 sm:grid-cols-[180px_1fr]"><img src={posProduct.variants?.find((variant) => variant.id === posVariantId)?.imageUrl || posProduct.imageUrl} alt={posProduct.name} className="aspect-[4/5] w-full rounded-lg bg-gray-100 object-cover" /><div className="space-y-4">
            {!!posProduct.variants?.length && <fieldset className="space-y-2"><legend className="text-sm font-semibold">Available variations</legend><div className="grid gap-2">{posProduct.variants.map((variant) => <label key={variant.id} className={`flex cursor-pointer items-center justify-between rounded-md border px-3 py-2 text-sm ${posVariantId === variant.id ? 'border-black bg-gray-50' : 'border-gray-200'} ${variant.stock <= 0 ? 'cursor-not-allowed opacity-40' : ''}`}><span className="flex items-center gap-2"><input type="radio" name="pos-variant" disabled={variant.stock <= 0} checked={posVariantId === variant.id} onChange={() => setPosVariantId(variant.id)} />{getVariantLabel(variant, posProduct.variationAttributes)}</span><span className="text-xs text-gray-500">{variant.stock} available</span></label>)}</div></fieldset>}
            <div className="space-y-2"><Label htmlFor="posQuantity">Quantity</Label><Input id="posQuantity" type="number" min="1" max={posProduct.variants?.find((variant) => variant.id === posVariantId)?.stock ?? posProduct.stock} value={posQuantity} onChange={(event) => setPosQuantity(Number(event.target.value))} /></div>
          </div></div>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setPosProduct(null)}>Cancel</Button><Button type="button" disabled={!!posProduct?.variants?.length && !posVariantId} onClick={addManualLine}><Plus className="mr-2 h-4 w-4" />Add to sale cart</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {isManager && activeTab === 'purchases' && <div className="space-y-6">
        <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
          <div className="mb-5"><h2 className="text-lg font-bold text-gray-900">Receive a purchase</h2><p className="mt-1 text-sm text-gray-500">Record stock as it arrives. Each receipt updates the same SKU quantities shown online and at POS.</p></div>
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_110px_140px_auto] md:items-end">
            <div className="space-y-1"><Label htmlFor="purchaseProduct">Product</Label><select id="purchaseProduct" value={purchaseProductId} onChange={(event) => { setPurchaseProductId(event.target.value); setPurchaseVariantId(''); }} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="">Select product</option>{products.map((product) => <option key={product.id} value={product.id} disabled={!product.variants?.length || product.status === 'inactive'}>{product.name}{!product.variants?.length ? ' · configure variations first' : ''}</option>)}</select></div>
            {purchaseProduct?.variants?.length ? <div className="space-y-1"><Label htmlFor="purchaseVariant">Variation</Label><select id="purchaseVariant" value={purchaseVariantId} onChange={(event) => setPurchaseVariantId(event.target.value)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="">Select variation</option>{purchaseProduct.variants.map((variant) => <option key={variant.id} value={variant.id}>{getVariantLabel(variant, purchaseProduct.variationAttributes)} · {variant.stock} on hand</option>)}</select></div> : <div className="space-y-1"><Label>SKU</Label><p className="flex h-10 items-center text-sm text-gray-500">Standard item</p></div>}
            <div className="space-y-1"><Label htmlFor="purchaseQuantity">Qty received</Label><Input id="purchaseQuantity" type="number" min="1" step="1" value={purchaseQuantity} onChange={(event) => setPurchaseQuantity(Number(event.target.value))} /></div>
            <div className="space-y-1"><Label htmlFor="purchaseUnitCost">Unit cost (₦)</Label><Input id="purchaseUnitCost" type="number" min="0" step="0.01" value={purchaseUnitCost} onChange={(event) => setPurchaseUnitCost(Number(event.target.value))} /></div>
            <Button type="button" variant="outline" onClick={addPurchaseLine}><Plus className="mr-2 h-4 w-4" />Add SKU</Button>
          </div>
          {purchaseProduct && <div className="mt-4 flex items-center gap-3 rounded-lg bg-gray-50 p-3"><img src={purchaseVariant?.imageUrl || purchaseProduct.imageUrl} alt={purchaseProduct.name} className="h-14 w-12 rounded object-cover" /><div><p className="text-sm font-semibold">{purchaseProduct.name}</p><p className="text-xs text-gray-500">{purchaseVariant ? getVariantLabel(purchaseVariant, purchaseProduct.variationAttributes) : 'Select a variation'} · {purchaseVariant?.stock ?? purchaseProduct.stock} currently on hand</p></div></div>}

          {purchaseLines.length > 0 && <form onSubmit={submitPurchase} className="mt-5 space-y-4">
            <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 px-3">
              {purchaseLines.map((line, index) => <div key={`${line.productId}-${line.variantId}-${index}`} className="flex flex-wrap items-center gap-3 py-3 text-sm"><span className="min-w-[180px] flex-1 font-medium">{line.quantity} × {line.productName}{line.variantLabel ? ` (${line.variantLabel})` : ''}</span><span className="text-gray-500">Unit {money(line.unitCost)}</span><span className="font-semibold">{money(line.unitCost * line.quantity)}</span><Button type="button" size="icon" variant="ghost" aria-label="Remove purchase SKU" onClick={() => setPurchaseLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}><Trash2 className="h-4 w-4 text-red-600" /></Button></div>)}
              <div className="flex justify-between py-3 font-bold"><span>Receipt cost</span><span>{money(purchaseTotalCost)}</span></div>
            </div>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <div className="space-y-1"><Label htmlFor="purchaseVendor">Vendor</Label><select id="purchaseVendor" value={purchaseVendorId} onChange={(event) => setPurchaseVendorId(event.target.value)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm" required><option value="">Select vendor</option>{vendors.filter((vendor) => vendor.status !== 'inactive').map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}</select></div>
              <div className="space-y-1"><Label htmlFor="purchaseReference">Invoice / reference</Label><Input id="purchaseReference" value={purchaseReference} onChange={(event) => setPurchaseReference(event.target.value)} placeholder="Invoice number" /></div>
              <div className="space-y-1"><Label htmlFor="purchaseNotes">Notes</Label><Input id="purchaseNotes" value={purchaseNotes} onChange={(event) => setPurchaseNotes(event.target.value)} placeholder="Optional notes" /></div>
            </div>
            {vendors.length === 0 && <p className="text-sm text-amber-700">Add a vendor in the Vendors section before receiving stock so purchases can be tracked.</p>}
            <div className="flex justify-end"><Button type="submit" disabled={busy || vendors.length === 0} className="bg-black text-white hover:bg-gray-800"><Truck className="mr-2 h-4 w-4" />{busy ? 'Receiving purchase...' : 'Receive purchase'}</Button></div>
          </form>}
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
          <div className="mb-4"><h2 className="text-lg font-bold text-gray-900">Purchase history</h2><p className="mt-1 text-sm text-gray-500">Received quantities and supplier costs are retained for reference.</p></div>
          {recentPurchases.length === 0 ? <p className="py-5 text-sm text-gray-500">No purchases have been recorded.</p> : <div className="divide-y divide-gray-100">{recentPurchases.map((purchase) => <article key={purchase.id} className="flex flex-wrap justify-between gap-3 py-4"><div><p className="font-semibold text-gray-900">{purchase.vendorName || purchase.supplier || 'Vendor not recorded'}{purchase.reference ? ` · ${purchase.reference}` : ''}</p><p className="mt-1 text-xs text-gray-500">{dateValue(purchase.receivedAt).toLocaleString()} · {(purchase.items || []).map((item: PurchaseLine) => `${item.quantity} × ${item.productName}${item.variantLabel ? ` (${item.variantLabel})` : ''}`).join(', ')}</p></div><p className="font-semibold">{money(purchase.totalCost)}</p></article>)}</div>}
        </section>
      </div>}

      {isManager && activeTab === 'staff' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-4"><h2 className="text-lg font-bold text-gray-900">Staff access</h2><p className="mt-1 text-sm text-gray-500">Accounts must sign up or log in once before you can assign a role.</p></div>
        <form onSubmit={assignStaffRole} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px_auto] sm:items-end">
          <div className="space-y-1"><Label htmlFor="staffEmail">Staff account email</Label><Input id="staffEmail" type="email" value={staffEmail} onChange={(event) => setStaffEmail(event.target.value)} placeholder="attendant@example.com" required /></div>
          <div className="space-y-1"><Label htmlFor="staffRole">Role</Label><select id="staffRole" value={staffRole} onChange={(event) => { setStaffRole(event.target.value as typeof staffRole); if (event.target.value === 'customer') setStaffCanSell(false); }} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="attendant">Store attendant</option><option value="manager">Manager</option><option value="customer">Remove staff access</option></select></div>
          <Button type="submit" className="h-10 bg-black text-white hover:bg-gray-800">Update access</Button>
          <label className={`flex items-center gap-2 text-sm sm:col-span-3 ${staffRole === 'customer' ? 'cursor-not-allowed text-gray-400' : 'cursor-pointer text-gray-700'}`}><input type="checkbox" className="h-4 w-4 accent-black" disabled={staffRole === 'customer'} checked={staffRole !== 'customer' && staffCanSell} onChange={(event) => setStaffCanSell(event.target.checked)} /><Banknote className="h-4 w-4" /><span>Can make sales at the POS</span></label>
        </form>
      </section>}

      {isManager && activeTab === 'vendors' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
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
      </section>}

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

      {isManager && activeTab === 'sales' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-5"><h2 className="text-lg font-bold text-gray-900">Sales ledger</h2><p className="mt-1 text-sm text-gray-500">Completed sales are listed here; reversals remain visible for an audit trail.</p></div>
        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg border border-gray-200 p-4"><p className="text-xs font-semibold uppercase text-gray-500">Lifetime revenue</p><p className="mt-2 text-2xl font-extrabold text-gray-900">{money(lifetimeRevenue)}</p></div>
          <div className="rounded-lg border border-gray-200 p-4"><p className="text-xs font-semibold uppercase text-gray-500">Cost of goods sold</p><p className="mt-2 text-2xl font-extrabold text-gray-900">{money(lifetimeCost)}</p><p className="mt-1 text-xs text-gray-500">From recorded purchase costs</p></div>
          <div className="rounded-lg border border-gray-200 p-4"><p className="text-xs font-semibold uppercase text-gray-500">Gross margin</p><p className={`mt-2 text-2xl font-extrabold ${lifetimeMargin >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>{money(lifetimeMargin)}</p><p className="mt-1 text-xs text-gray-500">{lifetimeRevenue > 0 ? `${((lifetimeMargin / lifetimeRevenue) * 100).toFixed(1)}% of revenue` : 'No revenue yet'}</p></div>
          <div className="rounded-lg border border-gray-200 p-4"><p className="text-xs font-semibold uppercase text-gray-500">Payment mix</p>{tenderBreakdown.length === 0 ? <p className="mt-2 text-sm text-gray-500">No completed sales.</p> : <div className="mt-2 space-y-1">{tenderBreakdown.map(([label, entry]) => <div key={label} className="flex items-center justify-between gap-3 text-xs"><span className="truncate text-gray-600">{label}</span><span className="shrink-0 font-semibold text-gray-900">{money(entry.total)}</span></div>)}</div>}</div>
        </div>
        {recentSales.length === 0 ? <p className="py-6 text-sm text-gray-500">No sales have been recorded yet.</p> : <div className="max-h-[560px] overflow-auto"><table className="w-full min-w-[980px] text-left text-sm"><thead className="sticky top-0 bg-white"><tr className="border-b text-xs uppercase text-gray-500"><th className="py-3 pr-4">Sale / items</th><th className="py-3 pr-4">Date</th><th className="py-3 pr-4">Source / payment</th><th className="py-3 pr-4 text-right">Total</th><th className="py-3 pr-4 text-right">Cost</th><th className="py-3 pr-4 text-right">Margin</th><th className="py-3 pr-2">Status</th><th className="py-3 text-right">Action</th></tr></thead><tbody className="divide-y divide-gray-100">{recentSales.map((sale) => {
          const tenderLabel = describeTender(sale.paymentMethod, findBankAccount(bankAccounts, sale.paymentAccountId));
          const hasCost = sale.costTotal !== undefined && sale.costTotal !== null;
          const marginValue = Number(sale.margin ?? (Number(sale.total || 0) - Number(sale.costTotal || 0)));
          return <tr key={sale.id}><td className="py-3 pr-4"><div className="font-medium">#{sale.id.slice(-8).toUpperCase()}</div><div className="mt-1 max-w-[300px] text-xs text-gray-500">{(sale.items || []).map((item: any) => `${item.quantity} × ${item.name}${item.variantLabel ? ` (${item.variantLabel})` : ''}`).join(', ')}</div>{sale.customerName && <div className="mt-1 text-xs text-gray-500">{sale.customerName}</div>}</td><td className="py-3 pr-4 text-gray-600">{dateValue(sale.createdAt).toLocaleString()}</td><td className="py-3 pr-4"><div className="text-gray-700">{sale.source === 'manual' ? 'Walk-in' : 'Online'}</div><div className="mt-0.5 text-xs text-gray-500">{tenderLabel}</div>{sale.paymentAccountName && sale.paymentMethod === 'bank_transfer' && <div className="mt-0.5 text-xs text-gray-400">{sale.paymentAccountName}</div>}</td><td className="py-3 pr-4 text-right font-semibold">{money(sale.total)}</td><td className="py-3 pr-4 text-right text-gray-600">{hasCost ? money(sale.costTotal) : <span className="text-gray-400">—</span>}</td><td className="py-3 pr-4 text-right">{hasCost ? <><div className={marginValue >= 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>{money(marginValue)}</div><div className="text-xs text-gray-500">{sale.marginPercent ?? (Number(sale.total) > 0 ? ((marginValue / Number(sale.total)) * 100).toFixed(1) : '0.0')}%</div></> : <span className="text-gray-400">—</span>}</td><td className="py-3 pr-2"><span className={sale.status === 'reversed' ? 'text-red-700' : 'text-emerald-700'}>{sale.status === 'reversed' ? 'Reversed' : 'Completed'}</span></td><td className="py-3 text-right">{sale.status === 'completed' && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleReverseSale(sale)}><RotateCcw className="mr-2 h-3.5 w-3.5" />Return</Button>}</td></tr>;
        })}</tbody></table></div>}
      </section>}
    </div>
  );
};