/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { CartProvider } from './contexts/CartContext';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { CartDrawer } from './components/CartDrawer';
import { Home } from './pages/Home';
import { Shop } from './pages/Shop';
import { Orders } from './pages/Orders';
import { OrderDetails } from './pages/OrderDetails';
import { Profile } from './pages/Profile';
import { ImageViewer } from './pages/ImageViewer';
import { ShortImageRedirect } from './pages/ShortImageRedirect';
import { Toaster } from './components/ui/sonner';
import { WhatsAppCommunity } from './components/WhatsAppCommunity';

const Admin = lazy(() => import('./pages/Admin').then((module) => ({ default: module.Admin })));

function AppRoutes() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith('/admin');

  return (
    <div className="min-h-screen w-full bg-[#FAFAFA] flex flex-col font-sans text-foreground">
      {!isAdminRoute && <Navbar />}
      <main className="flex-1 flex flex-col w-full">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/shop" element={<Shop />} />
          <Route path="/admin" element={<Suspense fallback={<div className="flex min-h-[50vh] items-center justify-center text-sm text-gray-500">Loading dashboard…</div>}><Admin /></Suspense>} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/orders/:orderId" element={<OrderDetails />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/view-image" element={<ImageViewer />} />
          <Route path="/img/:productId" element={<ShortImageRedirect />} />
          <Route path="/img/:productId/:imageIndex" element={<ShortImageRedirect />} />
        </Routes>
      </main>
      {!isAdminRoute && <Footer />}
      {!isAdminRoute && <CartDrawer />}
      {!isAdminRoute && <WhatsAppCommunity />}
      <Toaster position="bottom-right" />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <Router>
          <AppRoutes />
        </Router>
      </CartProvider>
    </AuthProvider>
  );
}

