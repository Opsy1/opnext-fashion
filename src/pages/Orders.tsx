import React, { useEffect, useState } from 'react';
import { collection, query, where, orderBy, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { Package, Loader2, ArrowLeft } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Link } from 'react-router-dom';

export const Orders = () => {
  const { user } = useAuth();
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    window.scrollTo(0, 0);
    const fetchOrders = async () => {
      if (!user) {
        setLoading(false);
        return;
      }
      try {
        const q = query(
          collection(db, 'orders'),
          where('userId', '==', user.uid),
          orderBy('createdAt', 'desc')
        );
        const querySnapshot = await getDocs(q);
        const ordersData = querySnapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        }));
        setOrders(ordersData);
      } catch (error) {
        console.error("Error fetching orders:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchOrders();
  }, [user]);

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
                      <p className="text-sm font-semibold text-gray-900">Order #{order.id.slice(-8).toUpperCase()}</p>
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold capitalize ${order.status === 'completed' ? 'bg-green-50 text-green-700' : order.status === 'reversed' || order.status === 'cancelled' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>
                        {order.status || 'pending'}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {order.createdAt?.toDate ? new Date(order.createdAt.toDate()).toLocaleDateString() : 'Recent'}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <p className="text-xs text-gray-500">Total Amount</p>
                      <p className="font-semibold text-gray-900">₦{Number(order.total).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</p>
                    </div>
                  </div>
                </div>
                <div className="p-6">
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
