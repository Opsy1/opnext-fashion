import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Minus, PackageCheck, Plus, RotateCcw, Search, Trash2, Truck } from 'lucide-react';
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

interface AdminOperationsProps {
  products: Product[];
  operatorId: string;
  isManager: boolean;
  activeTab: 'overview' | 'orders' | 'inventory' | 'purchases' | 'sales' | 'pos' | 'payments' | 'staff' | 'vendors' | 'customers' | 'reports' | 'settings';
  onInventoryChanged: () => void;
  onPurchaseCostsChange?: (costs: Record<string, number>) => void;
}

interface PaymentDetails {
  bankName: string;
  accountName: string;
  accountNumber: string;
  enabledPaymentMethods: PaymentMethod[];
}

const emptyPaymentDetails: PaymentDetails = { bankName: '', accountName: '', accountNumber: '', enabledPaymentMethods: ['cash', 'bank_transfer'] };
const money = (value: number) => `₦${Number(value || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateValue = (value: any) => value?.toDate ? value.toDate() : new Date(value || 0);

export const AdminOperations: React.FC<AdminOperationsProps> = ({ products, operatorId, isManager, activeTab, onInventoryChanged, onPurchaseCostsChange }) => {
  const [orders, setOrders] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [paymentDetails, setPaymentDetails] = useState<PaymentDetails>(emptyPaymentDetails);
  const [customerName, setCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [manualLines, setManualLines] = useState<SaleLineInput[]>([]);
  const [posSearch, setPosSearch] = useState('');
  const [posProduct, setPosProduct] = useState<Product | null>(null);
  const [posVariantId, setPosVariantId] = useState('');
  const [posQuantity, setPosQuantity] = useState(1);
  const [staffEmail, setStaffEmail] = useState('');
  const [staffRole, setStaffRole] = useState<'attendant' | 'manager' | 'customer'>('attendant');
  const [purchaseRows, setPurchaseRows] = useState<any[]>([]);
  const [purchaseProductId, setPurchaseProductId] = useState('');
  const [purchaseVariantId, setPurchaseVariantId] = useState('');
  const [purchaseQuantity, setPurchaseQuantity] = useState(1);
  const [purchaseUnitCost, setPurchaseUnitCost] = useState(0);
  const [purchaseLines, setPurchaseLines] = useState<PurchaseLine[]>([]);
  const [purchaseSupplier, setPurchaseSupplier] = useState('');
  const [purchaseReference, setPurchaseReference] = useState('');
  const [purchaseNotes, setPurchaseNotes] = useState('');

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

  const refresh = async () => {
    setLoading(true);
    try {
      const orderSnapshot = await getDocs(collection(db, 'orders'));
      setOrders(orderSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      if (isManager) {
        const [salesSnapshot, settingsSnapshot, purchasesSnapshot] = await Promise.all([
          getDocs(collection(db, 'sales')),
          getDoc(doc(db, 'storeSettings', 'payment')),
          getDocs(collection(db, 'purchases')),
        ]);
        setSales(salesSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        setPurchaseRows(purchasesSnapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        if (settingsSnapshot.exists()) setPaymentDetails({ ...emptyPaymentDetails, ...settingsSnapshot.data() } as PaymentDetails);
      } else {
        setSales([]);
        setPurchaseRows([]);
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

  const savePaymentDetails = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await setDoc(doc(db, 'storeSettings', 'payment'), paymentDetails, { merge: true });
      toast.success('Payment settings saved.');
    } catch (error) {
      console.error('Failed to save bank details:', error);
      toast.error('Could not save bank-transfer instructions.');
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
      await assignRole({ email: staffEmail, role: staffRole });
      setStaffEmail('');
      toast.success(`Role updated for ${staffEmail}. They may need to sign in again.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update this account role.');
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
    setBusy(true);
    try {
      const purchaseId = await receivePurchase(purchaseLines, purchaseSupplier, purchaseReference, purchaseNotes, operatorId);
      setPurchaseLines([]);
      setPurchaseSupplier('');
      setPurchaseReference('');
      setPurchaseNotes('');
      await refresh();
      await onInventoryChanged();
      toast.success(`Purchase ${purchaseId.slice(-8).toUpperCase()} received and stock updated.`);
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
    setBusy(true);
    try {
      await createManualSale(manualLines, paymentMethod, customerName, operatorId);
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
        <form onSubmit={savePaymentDetails} className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
          <div className="space-y-1"><Label htmlFor="bankName">Bank</Label><Input id="bankName" value={paymentDetails.bankName} onChange={(event) => setPaymentDetails((details) => ({ ...details, bankName: event.target.value }))} required={paymentDetails.enabledPaymentMethods.includes('bank_transfer')} /></div>
          <div className="space-y-1"><Label htmlFor="accountName">Account name</Label><Input id="accountName" value={paymentDetails.accountName} onChange={(event) => setPaymentDetails((details) => ({ ...details, accountName: event.target.value }))} required={paymentDetails.enabledPaymentMethods.includes('bank_transfer')} /></div>
          <div className="space-y-1"><Label htmlFor="accountNumber">Account number</Label><Input id="accountNumber" value={paymentDetails.accountNumber} onChange={(event) => setPaymentDetails((details) => ({ ...details, accountNumber: event.target.value }))} required={paymentDetails.enabledPaymentMethods.includes('bank_transfer')} /></div>
          <Button type="submit" className="h-10 bg-black text-white hover:bg-gray-800">Save account</Button>
        </form>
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

      {isManager && activeTab === 'pos' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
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
                <div className="flex items-center justify-between text-lg font-bold"><span>Total</span><span>{money(manualTotal)}</span></div>
                <Button type="submit" disabled={busy || manualLines.length === 0 || paymentDetails.enabledPaymentMethods.length === 0} className="h-11 w-full bg-black text-white hover:bg-gray-800">{busy ? 'Saving sale...' : 'Complete sale'}</Button>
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
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1"><Label htmlFor="purchaseSupplier">Supplier</Label><Input id="purchaseSupplier" value={purchaseSupplier} onChange={(event) => setPurchaseSupplier(event.target.value)} placeholder="Supplier name" /></div>
              <div className="space-y-1"><Label htmlFor="purchaseReference">Invoice / reference</Label><Input id="purchaseReference" value={purchaseReference} onChange={(event) => setPurchaseReference(event.target.value)} placeholder="Invoice number" /></div>
              <div className="space-y-1"><Label htmlFor="purchaseNotes">Notes</Label><Input id="purchaseNotes" value={purchaseNotes} onChange={(event) => setPurchaseNotes(event.target.value)} placeholder="Optional notes" /></div>
            </div>
            <div className="flex justify-end"><Button type="submit" disabled={busy} className="bg-black text-white hover:bg-gray-800"><Truck className="mr-2 h-4 w-4" />{busy ? 'Receiving purchase...' : 'Receive purchase'}</Button></div>
          </form>}
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
          <div className="mb-4"><h2 className="text-lg font-bold text-gray-900">Purchase history</h2><p className="mt-1 text-sm text-gray-500">Received quantities and supplier costs are retained for reference.</p></div>
          {recentPurchases.length === 0 ? <p className="py-5 text-sm text-gray-500">No purchases have been recorded.</p> : <div className="divide-y divide-gray-100">{recentPurchases.map((purchase) => <article key={purchase.id} className="flex flex-wrap justify-between gap-3 py-4"><div><p className="font-semibold text-gray-900">{purchase.supplier || 'Supplier not entered'}{purchase.reference ? ` · ${purchase.reference}` : ''}</p><p className="mt-1 text-xs text-gray-500">{dateValue(purchase.receivedAt).toLocaleString()} · {(purchase.items || []).map((item: PurchaseLine) => `${item.quantity} × ${item.productName}${item.variantLabel ? ` (${item.variantLabel})` : ''}`).join(', ')}</p></div><p className="font-semibold">{money(purchase.totalCost)}</p></article>)}</div>}
        </section>
      </div>}

      {isManager && activeTab === 'staff' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-4"><h2 className="text-lg font-bold text-gray-900">Staff access</h2><p className="mt-1 text-sm text-gray-500">Accounts must sign up or log in once before you can assign a role.</p></div>
        <form onSubmit={assignStaffRole} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px_auto] sm:items-end">
          <div className="space-y-1"><Label htmlFor="staffEmail">Staff account email</Label><Input id="staffEmail" type="email" value={staffEmail} onChange={(event) => setStaffEmail(event.target.value)} placeholder="attendant@example.com" required /></div>
          <div className="space-y-1"><Label htmlFor="staffRole">Role</Label><select id="staffRole" value={staffRole} onChange={(event) => setStaffRole(event.target.value as typeof staffRole)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="attendant">Store attendant</option><option value="manager">Manager</option><option value="customer">Remove staff access</option></select></div>
          <Button type="submit" className="h-10 bg-black text-white hover:bg-gray-800">Update access</Button>
        </form>
      </section>}

      {isManager && activeTab === 'sales' && <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
        <div className="mb-5"><h2 className="text-lg font-bold text-gray-900">Sales ledger</h2><p className="mt-1 text-sm text-gray-500">Completed sales are listed here; reversals remain visible for an audit trail.</p></div>
        {recentSales.length === 0 ? <p className="py-6 text-sm text-gray-500">No sales have been recorded yet.</p> : <div className="max-h-[560px] overflow-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="sticky top-0 bg-white"><tr className="border-b text-xs uppercase text-gray-500"><th className="py-3 pr-4">Sale / items</th><th className="py-3 pr-4">Date</th><th className="py-3 pr-4">Source / payment</th><th className="py-3 pr-4">Total</th><th className="py-3 pr-2">Status</th><th className="py-3 text-right">Action</th></tr></thead><tbody className="divide-y divide-gray-100">{recentSales.map((sale) => <tr key={sale.id}><td className="py-3 pr-4"><div className="font-medium">#{sale.id.slice(-8).toUpperCase()}</div><div className="mt-1 max-w-[300px] text-xs text-gray-500">{(sale.items || []).map((item: any) => `${item.quantity} × ${item.name}${item.variantLabel ? ` (${item.variantLabel})` : ''}`).join(', ')}</div>{sale.customerName && <div className="mt-1 text-xs text-gray-500">{sale.customerName}</div>}</td><td className="py-3 pr-4 text-gray-600">{dateValue(sale.createdAt).toLocaleString()}</td><td className="py-3 pr-4 text-gray-600">{sale.source === 'manual' ? 'Walk-in' : 'Online'} / {String(sale.paymentMethod || '').replace('_', ' ')}</td><td className="py-3 pr-4 font-semibold">{money(sale.total)}</td><td className="py-3 pr-2"><span className={sale.status === 'reversed' ? 'text-red-700' : 'text-emerald-700'}>{sale.status === 'reversed' ? 'Reversed' : 'Completed'}</span></td><td className="py-3 text-right">{sale.status === 'completed' && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleReverseSale(sale)}><RotateCcw className="mr-2 h-3.5 w-3.5" />Return</Button>}</td></tr>)}</tbody></table></div>}
      </section>}
    </div>
  );
};