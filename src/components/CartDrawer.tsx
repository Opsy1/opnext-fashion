import React, { useState } from 'react';
import { Minus, Plus, Trash2, ShoppingBag, CreditCard, CheckCircle2, Package, Truck, Info, History } from 'lucide-react';
import { useCart } from '../contexts/CartContext';
import { useAuth } from '../contexts/AuthContext';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "./ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";
import { toast } from 'sonner';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Link, useNavigate } from 'react-router-dom';

export const CartDrawer = () => {
  const { items, isCartOpen, setIsCartOpen, updateQuantity, removeFromCart, total, clearCart } = useCart();
  const { user } = useAuth();
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isSuccessOpen, setIsSuccessOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const navigate = useNavigate();

  const startCheckout = async () => {
    if (items.length === 0) return;
    setIsCartOpen(false);
    
    // Format cart text for WhatsApp
    let cartText = `*New Order Request*\n\n`;
    items.forEach(item => {
      cartText += `• ${item.name} (x${item.quantity}) - ₦${(item.price * item.quantity).toFixed(2)}\n`;
    });
    cartText += `\n*Subtotal:* ₦${total.toFixed(2)}`;
    
    // Ensure you use international format. We use a placeholder here but it can be replaced with real number.
    const sellerPhoneNumber = '+2347069214993'; // Replace with the real seller's WhatsApp number
    const encodedText = encodeURIComponent(cartText);
    const whatsappUrl = `https://wa.me/${sellerPhoneNumber}?text=${encodedText}`;
    
    window.open(whatsappUrl, '_blank');
  };

  const processPayment = (e: React.FormEvent) => {
    e.preventDefault();
    setIsProcessing(true);
    
    // Simulate payment processing
    setTimeout(() => {
      setIsProcessing(false);
      setIsCheckoutOpen(false);
      clearCart();
      
      setTimeout(() => {
        setIsSuccessOpen(true);
      }, 300);
    }, 2000);
  };

  return (
    <>
      <Sheet open={isCartOpen} onOpenChange={setIsCartOpen}>
        <SheetContent className="flex flex-col w-full sm:max-w-lg bg-white border-l p-0 sm:p-0">
          <SheetHeader className="p-6 border-b border-gray-100">
            <SheetTitle className="flex items-center text-2xl font-bold tracking-tight text-gray-900">
              <ShoppingBag className="mr-3 h-6 w-6" />
              Your Cart
              <span className="ml-2 inline-flex items-center justify-center bg-gray-100 text-gray-600 text-sm font-semibold h-7 w-7 rounded-full">
                {items.length}
              </span>
            </SheetTitle>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto p-6 bg-gray-50/50">
            {!user ? (
              <div className="flex flex-col items-center justify-center h-full text-center space-y-6">
                <div className="h-24 w-24 bg-gray-100 rounded-full flex items-center justify-center text-gray-400">
                  <ShoppingBag className="h-10 w-10" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-semibold text-gray-900">Sign in to view your cart</h3>
                  <p className="text-gray-500 max-w-[250px]">You must be logged in to add items and checkout.</p>
                </div>
                <Button 
                  className="bg-black text-white hover:bg-gray-800 rounded-full px-8 h-12"
                  onClick={() => setIsCartOpen(false)}
                >
                  Close
                </Button>
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center space-y-6">
                <div className="h-24 w-24 bg-gray-100 rounded-full flex items-center justify-center text-gray-400">
                  <ShoppingBag className="h-10 w-10" />
                </div>
                <div className="space-y-2">
                  <h3 className="text-xl font-semibold text-gray-900">Your cart is empty</h3>
                  <p className="text-gray-500 max-w-[250px]">Looks like you haven't added anything to your cart yet.</p>
                </div>
                <Button 
                  className="bg-black text-white hover:bg-gray-800 rounded-full px-8 h-12"
                  onClick={() => setIsCartOpen(false)}
                >
                  Start Shopping
                </Button>
              </div>
            ) : (
              <div className="space-y-6">
                {items.map((item) => (
                  <div key={item.id} className="flex space-x-5 bg-white p-4 rounded-2xl border border-gray-100 shadow-sm">
                    <div className="h-24 w-20 sm:w-24 rounded-xl overflow-hidden bg-gray-50 flex-shrink-0">
                      <img 
                        src={item.imageUrl} 
                        alt={item.name} 
                        className="h-full w-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                    <div className="flex-1 flex flex-col justify-between py-1">
                      <div className="flex justify-between items-start">
                        <div className="pr-4">
                          <h4 className="text-base font-semibold text-gray-900 line-clamp-1">{item.name}</h4>
                          <p className="text-sm text-gray-500 mt-1 uppercase tracking-wider text-xs">{item.category}</p>
                        </div>
                        <p className="text-base font-semibold text-gray-900 whitespace-nowrap">₦{(item.price * item.quantity).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</p>
                      </div>
                      
                      <div className="flex items-center justify-between mt-4">
                        <div className="flex items-center bg-gray-50 border border-gray-200 rounded-lg">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-8 w-8 text-gray-500 hover:text-black rounded-r-none"
                            onClick={() => updateQuantity(item.id, item.quantity - 1)}
                          >
                            <Minus className="h-3 w-3" />
                          </Button>
                          <span className="w-8 flex items-center justify-center text-sm font-medium text-gray-900 select-none">
                            {item.quantity}
                          </span>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-8 w-8 text-gray-500 hover:text-black rounded-l-none"
                            onClick={() => updateQuantity(item.id, item.quantity + 1)}
                          >
                            <Plus className="h-3 w-3" />
                          </Button>
                        </div>
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          className="h-8 w-8 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-full"
                          onClick={() => removeFromCart(item.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {items.length > 0 && (
            <div className="px-6 py-6 bg-white border-t border-gray-100">
              <div className="space-y-3 mb-6 font-medium text-sm text-gray-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>₦{total.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                </div>
                <div className="flex justify-between text-gray-500">
                  <span>Shipping</span>
                  <span>Calculated with seller</span>
                </div>
                <div className="flex justify-between text-xl font-bold text-gray-900 pt-3 border-t border-gray-100 mt-3 border-dashed">
                  <span>Total Option</span>
                  <span>₦{total.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                </div>
              </div>
              <Button 
                className="w-full h-14 bg-green-600 hover:bg-green-700 text-white text-lg rounded-xl shadow-lg shadow-green-600/20 transition-transform active:scale-[0.98]" 
                onClick={startCheckout}
              >
                Checkout via WhatsApp
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
};
