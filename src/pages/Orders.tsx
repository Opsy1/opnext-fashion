import React, { useEffect, useState } from 'react';
import { collection, query, where, getDocs, doc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { Package, Loader2, ArrowLeft, Copy, Check, MessageCircle, Clock3, CreditCard, Truck } from 'lucide-react';
import { Button } from '../components/ui/button';
import { getOrderReference } from '../lib/utils';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';

export const Orders = () => {
  const { user } = useAuth();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [copiedOrderId, setCopiedOrderId] = useState('');

  useEffect(() => {
    window.scrollTo(0, 0);
    const fetchOrders = async () => {
      if (!user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError('');
      try {
        const q = query(
          collection(db, 'orders'),
          where('userId', '==', user.uid)
        );
        const querySnapshot = await getDocs(q);
        const ordersData = querySnapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        } as any)).sort((left, right) => {
          const leftDate = left.createdAt?.toDate ? left.createdAt.toDate().getTime() : new Date(left.createdAt || 0).getTime();
          const rightDate = right.createdAt?.toDate ? right.createdAt.toDate().getTime() : new Date(right.createdAt || 0).getTime();
          return rightDate - leftDate;
        });
        setOrders(ordersData);
      } catch (error) {
        console.error("Error fetching orders:", error);
        setLoadError('We could not load your order history. Please try again.');
        toast.error('Could not load your order history.');
      } finally {
        setLoading(false);
      }
    };

    fetchOrders();
  }, [user]);

  const copyAccountNumber = async (order: any) => {
    try {
      await navigator.clipboard.writeText(String(order.paymentAccountNumber || ''));
      setCopiedOrderId(order.id);
      toast.success('Account number copied.');
      window.setTimeout(() => setCopiedOrderId(''), 2000);
    } catch {
      toast.error('Could not copy the account number. Please copy it manually.');
    }
  };

  const notifySeller = async (order: any) => {
    const orderLink = `${window.location.origin}/orders/${encodeURIComponent(order.id)}`;
    const message = `*New order request for confirmation*\n\nOrder reference: #${getOrderReference(order.id)}\nBusiness: ${order.businessName || '—'}\nCustomer: ${order.customerName || user?.displayName || user?.email || 'Customer'}\n${order.transferName ? `Transfer name: ${order.transferName}\n` : ''}Account paid into: ${order.paymentBankName || '—'} · ${order.paymentAccountNumber || '—'}\nOrder details: ${orderLink}`;
    const whatsappUrl = `https://wa.me/2347088796924?text=${encodeURIComponent(message)}`;
    const whatsappWindow = window.open(whatsappUrl, '_blank');

    try {
      if (order.paymentStatus === 'awaiting_payment') {
        await updateDoc(doc(db, 'orders', order.id), { paymentStatus: 'awaiting_confirmation', paymentReportedAt: new Date() });
        setOrders((current) => current.map((entry) => entry.id === order.id ? { ...entry, paymentStatus: 'awaiting_confirmation' } : entry));
      }
      toast.success('WhatsApp opened with the message. Tap Send in WhatsApp to notify the seller.');
    } catch (error) {
      console.error('Could not update payment status:', error);
      toast.error('WhatsApp opened, but the order status could not be updated. You can still resend the message.');
    }
    if (!whatsappWindow) window.location.assign(whatsappUrl);
  };

  if (!user) {
    return (
      <div className="flex-1 flex items-center justify-center bg-gray-50/50 min-h-[60vh]">
        <div className="text-center space-y-4">
          <Package className="h-12 w-12 text-gray-400 mx-auto" />
          <h2 className="text-2xl font-bold text-gray-900">Sign in to view orders</h2>
          <p className="text-gray-500">You need to be logged in to access your order history.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 bg-[#FAFAFA] min-h-[80vh] py-12">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-8 flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-gray-900">Order History</h1>
            <p className="text-gray-500 mt-2">View and track your previous orders.</p>
          </div>
          <Link to="/shop">
            <Button variant="outline" className="rounded-full shadow-sm">
              <ArrowLeft className="mr-2 h-4 w-4" /> Back to Shop
            </Button>
          </Link>
        </div>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-10 w-10 animate-spin text-gray-400" />
          </div>
        ) : loadError ? (
          <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-8 text-center text-sm text-amber-900">{loadError}</div>
        ) : orders.length === 0 ? (
          <div className="bg-white rounded-3xl p-12 text-center border border-gray-100 shadow-sm">
            <Package className="h-16 w-16 text-gray-200 mx-auto mb-4" />
            <h3 className="text-xl font-semibold text-gray-900">No orders yet</h3>
            <p className="text-gray-500 mt-2 mb-6">Looks like you haven't made any purchases.</p>
            <Link to="/shop">
              <Button className="rounded-full bg-black text-white hover:bg-gray-800 px-8">
                Start Shopping
              </Button>
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            {orders.map((order) => (
              <div key={order.id} className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
                <div className="bg-gray-50/50 px-6 py-4 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-gray-900">Order #{getOrderReference(order.id)}</p>
                      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${order.status === 'processing' ? 'bg-blue-50 text-blue-700' : order.status === 'completed' ? 'bg-green-50 text-green-700' : order.status === 'cancelled' || order.status === 'reversed' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>
                        {order.status === 'processing' ? (order.fulfillmentStatus === 'delivered' ? 'dispatched' : order.fulfillmentStatus || 'packing') : order.status || 'pending'}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {order.createdAt?.toDate ? new Date(order.createdAt.toDate()).toLocaleDateString() : 'Recent'}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <p className="text-xs text-gray-500">Items subtotal</p>
                      <p className="font-semibold text-gray-900">₦{Number(order.itemSubtotal ?? order.total).toLocaleString('en-NG', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</p>
                    </div>
                    <Link to={`/orders/${encodeURIComponent(order.id)}`} className="text-sm font-medium text-blue-700 hover:underline">View order</Link>
                  </div>
                </div>
                <div className="border-b border-gray-100 px-6 py-4">
                  <div className="grid grid-cols-3 gap-2 text-center text-xs sm:text-sm">
                    <div className={`rounded-xl px-2 py-3 ${order.status === 'cancelled' ? 'bg-gray-50 text-gray-400' : 'bg-emerald-50 text-emerald-800'}`}><Package className="mx-auto mb-1 h-4 w-4" />Order saved</div>
                    <div className={`rounded-xl px-2 py-3 ${order.paymentStatus === 'confirmed' || order.paymentStatus === 'partially_refunded' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}><CreditCard className="mx-auto mb-1 h-4 w-4" />{order.paymentStatus === 'awaiting_payment' ? 'Payment needed' : order.paymentStatus === 'awaiting_confirmation' ? 'Checking payment' : order.paymentStatus === 'confirmed' || order.paymentStatus === 'partially_refunded' ? 'Payment confirmed' : 'Payment pending'}</div>
                    <div className={`rounded-xl px-2 py-3 ${order.fulfillmentStatus === 'dispatched' || order.fulfillmentStatus === 'delivered' || order.status === 'completed' ? 'bg-emerald-50 text-emerald-800' : 'bg-gray-50 text-gray-600'}`}><Truck className="mx-auto mb-1 h-4 w-4" />{order.fulfillmentStatus === 'delivered' ? 'dispatched' : order.fulfillmentStatus || (order.status === 'processing' ? 'Packing' : 'Awaiting approval')}</div>
                  </div>
                </div>
                <div className="p-6">
                  {order.paymentStatus === 'awaiting_payment' && (
                    <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
                      <div className="flex items-start gap-3">
                        <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                        <div className="min-w-0 flex-1">
                          <h3 className="font-semibold text-amber-950">Transfer the items subtotal</h3>
                          <p className="mt-1 text-sm text-amber-900">Shipping has not been priced yet. Confirm the delivery fee with the seller before paying if you need the full delivered cost.</p>
                          <dl className="mt-4 space-y-2 text-sm text-gray-800">
                            <div className="flex justify-between gap-3"><dt className="text-gray-600">Bank</dt><dd className="text-right font-medium">{order.paymentBankName || '—'}</dd></div>
                            <div className="flex justify-between gap-3"><dt className="text-gray-600">Account name</dt><dd className="text-right font-medium">{order.paymentAccountHolder || '—'}</dd></div>
                            <div className="flex items-center justify-between gap-3"><dt className="text-gray-600">Account number</dt><dd className="flex items-center gap-2 font-semibold"><span>{order.paymentAccountNumber || '—'}</span>{order.paymentAccountNumber && <Button type="button" variant="outline" size="sm" onClick={() => void copyAccountNumber(order)} className="h-8 gap-1 px-2">{copiedOrderId === order.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copiedOrderId === order.id ? 'Copied' : 'Copy'}</Button>}</dd></div>
                            <div className="flex justify-between gap-3 border-t border-amber-200 pt-2 font-semibold"><dt>Items subtotal</dt><dd>₦{Number(order.itemSubtotal ?? order.total).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</dd></div>
                          </dl>
                          <Button type="button" onClick={() => void notifySeller(order)} className="mt-4 w-full bg-green-700 text-white hover:bg-green-800"><MessageCircle className="mr-2 h-4 w-4" />I’ve paid · notify seller</Button>
                        </div>
                      </div>
                    </div>
                  )}
                  {order.paymentStatus === 'awaiting_confirmation' && <p className="mb-5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">You reported your payment. The seller can confirm it after receiving your WhatsApp message.</p>}
                  {order.status === 'pending' && order.paymentStatus === 'awaiting_confirmation' && <div className="mb-5 rounded-xl border border-gray-200 bg-white p-4"><p className="text-sm text-gray-600">If WhatsApp was interrupted or you closed it before sending, you can reopen the message here.</p><Button type="button" onClick={() => void notifySeller(order)} className="mt-3 w-full bg-green-700 text-white hover:bg-green-800"><MessageCircle className="mr-2 h-4 w-4" />Resend WhatsApp notification</Button><p className="mt-2 text-xs text-gray-500">After WhatsApp opens, tap Send to deliver the notification.</p></div>}
                  <div className="space-y-4">
                    {order.items?.map((item: any, i: number) => (
                      <div key={i} className="flex items-center gap-4">
                        <div className="h-16 w-16 bg-gray-50 rounded-lg overflow-hidden border border-gray-100 shrink-0">
                          {item.imageUrl ? (
                             <img src={item.imageUrl} alt={item.name} className="h-full w-full object-cover" />
                          ) : (
                             <Package className="h-6 w-6 text-gray-300 m-auto mt-5" />
                          )}
                        </div>
                        <div className="flex-1">
                          <h4 className="text-sm font-semibold text-gray-900 line-clamp-1">{item.name}</h4>
                          <p className="text-sm text-gray-500 mt-0.5">
                            {[item.variantLabel, item.size, item.color].filter(Boolean).join(' · ') || (item.variations || []).map((variation: any) => `${variation.name}: ${variation.value}`).join(' · ')}
                            {[item.variantLabel, item.size, item.color].some(Boolean) || item.variations?.length ? ' · ' : ''}Quantity: {item.quantity}
                          </p>
                        </div>
                        <p className="text-sm font-medium text-gray-900">
                          ₦{(item.price * item.quantity).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
