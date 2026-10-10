import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Package } from 'lucide-react';
import { db } from '../lib/firebase';
import { getOrderReference } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';

const money = (value: unknown) => `₦${Number(value || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const OrderDetails = () => {
  const { orderId = '' } = useParams();
  const { user } = useAuth();
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let active = true;
    const loadOrder = async () => {
      if (!user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError('');
      try {
        const snapshot = await getDoc(doc(db, 'orders', orderId));
        if (!snapshot.exists()) throw new Error('Order not found.');
        if (active) setOrder({ id: snapshot.id, ...snapshot.data() });
      } catch (error) {
        console.error('Could not load shared order details:', error);
        if (active) setLoadError('This order is unavailable. Sign in with the buyer or seller account that has access to it.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadOrder();
    return () => { active = false; };
  }, [orderId, user]);

  return (
    <div className="flex-1 bg-gray-50 px-4 py-10 sm:px-6">
      <div className="mx-auto max-w-3xl">
        <Link to="/orders" className="mb-6 inline-flex items-center text-sm font-medium text-gray-600 hover:text-gray-900"><ArrowLeft className="mr-2 h-4 w-4" />Orders</Link>
        {loading ? <div className="flex justify-center py-24"><Loader2 className="h-9 w-9 animate-spin text-gray-400" /></div>
          : !user ? <section className="rounded-2xl bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-bold">Sign in to view this order</h1><p className="mt-2 text-sm text-gray-600">Use the buyer or seller account that has access to the order. Sign in from the menu, then open this link again.</p></section>
            : loadError ? <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">{loadError}</div>
              : order && <article className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
                <header className="border-b border-gray-100 bg-gray-50 px-6 py-5"><p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Order details</p><h1 className="mt-1 text-2xl font-bold">#{getOrderReference(order.id)}</h1><p className="mt-2 text-sm text-gray-600">{order.businessName || 'Customer'}{order.customerName ? ` · ${order.customerName}` : ''}</p></header>
                <section className="divide-y divide-gray-100 px-6">
                  {(order.items || []).map((item: any, index: number) => <div key={`${item.productId || item.name}-${index}`} className="flex items-start justify-between gap-4 py-4"><div className="flex min-w-0 gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gray-50">{item.imageUrl ? <img src={item.imageUrl} alt="" className="h-full w-full rounded-lg object-cover" /> : <Package className="h-5 w-5 text-gray-400" />}</div><div className="min-w-0"><p className="font-medium text-gray-900">{item.name}</p><p className="mt-1 text-sm text-gray-500">Qty {item.quantity}{item.variantLabel ? ` · ${item.variantLabel}` : ''}{item.variations?.length ? ` · ${item.variations.map((entry: any) => `${entry.name}: ${entry.value}`).join(', ')}` : ''}</p></div></div><p className="shrink-0 text-sm font-medium">{money(Number(item.price || 0) * Number(item.quantity || 0))}</p></div>)}
                </section>
                <footer className="space-y-3 border-t border-gray-100 bg-gray-50/70 px-6 py-5 text-sm"><div className="flex justify-between"><span className="text-gray-600">Items total</span><strong>{money(order.itemSubtotal ?? order.total)}</strong></div>{order.shippingFee != null && <div className="flex justify-between"><span className="text-gray-600">Shipping</span><strong>{money(order.shippingFee)}</strong></div>}<div className="flex justify-between border-t border-gray-200 pt-3 text-base"><span className="font-semibold">Total</span><strong>{money(order.total)}</strong></div><div className="pt-2 text-gray-600">Account paid into: <span className="font-medium text-gray-900">{order.paymentBankName || '—'} · {order.paymentAccountNumber || '—'}</span></div></footer>
              </article>}
      </div>
    </div>
  );
};
