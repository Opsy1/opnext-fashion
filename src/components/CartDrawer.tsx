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
import { ProductVariation, CartItem } from '../types';

export const CartDrawer = () => {
  const { items, isCartOpen, setIsCartOpen, updateQuantity, updateVariations, removeFromCart, total, clearCart } = useCart();
  const { user } = useAuth();
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isSuccessOpen, setIsSuccessOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [editingVariationsFor, setEditingVariationsFor] = useState<string | null>(null);
  const [tempVariations, setTempVariations] = useState<ProductVariation[]>([]);
  const navigate = useNavigate();

  const openVariationEditor = (item: CartItem) => {
    setTempVariations(item.selectedVariations || []);
    setEditingVariationsFor(item.product.id);
  };

  const hasMissingVariations = items.some(item => {
    if (!item.product.variations || item.product.variations.length === 0) return false;
    return !item.selectedVariations || item.selectedVariations.length !== item.product.variations.length;
  });

  const saveVariations = () => {
    if (editingVariationsFor) {
      updateVariations(editingVariationsFor, tempVariations);
      setEditingVariationsFor(null);
    }
  };

  const getItemPrice = (item: CartItem) => {
    let itemPrice = item.product.price;
    if (item.selectedVariations) {
      item.selectedVariations.forEach((v: ProductVariation) => {
        if (v.priceModifier) {
          itemPrice += v.priceModifier;
        }
      });
    }
    return itemPrice;
  };

  const startCheckout = async () => {
    if (items.length === 0) return;
    
    const missingVariations = items.filter(item => {
      if (!item.product.variations || item.product.variations.length === 0) return false;
      return !item.selectedVariations || item.selectedVariations.length !== item.product.variations.length;
    });
    
    if (missingVariations.length > 0) {
      toast.error('Please select variations for all products before checkout');
      return;
    }
    
    setIsCartOpen(false);
    
    let cartText = `*New Order Request*\n\n`;
    items.forEach(item => {
      let itemPrice = getItemPrice(item);
      cartText += `• ${item.product.name} (x${item.quantity}) - ₦${(itemPrice * item.quantity).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}\n`;
      if (item.selectedVariations && item.selectedVariations.length > 0) {
        const varText = item.selectedVariations.map((v: ProductVariation) => `${v.name}: ${v.value}`).join(', ');
        cartText += `  Variations: ${varText}\n`;
      }
    });
    cartText += `\n*Subtotal:* ₦${total.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    
    const sellerPhoneNumber = '+2347069214993';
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
                  <div key={item.product.id} className="flex space-x-4 bg-white p-4 rounded-2xl border border-gray-100 shadow-sm">
                    <div className="h-20 w-16 sm:h-24 sm:w-20 rounded-xl overflow-hidden bg-gray-50 flex-shrink-0">
                      <img 
                        src={item.product.imageUrl} 
                        alt={item.product.name} 
                        className="h-full w-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                    <div className="flex-1 flex flex-col justify-between py-1">
                      <div className="flex justify-between items-start">
                        <div className="pr-2">
                          <h4 className="text-sm sm:text-base font-semibold text-gray-900 line-clamp-1">{item.product.name}</h4>
                          <p className="text-xs sm:text-sm text-gray-500 mt-0.5 uppercase tracking-wider">{item.product.category}</p>
                          {item.product.variations && item.product.variations.length > 0 && (
                            <div className="mt-2">
                              {item.selectedVariations && item.selectedVariations.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {item.selectedVariations.map((v: ProductVariation, idx: number) => (
                                    <span key={idx} className="inline-flex items-center px-2 py-0.5 rounded-md bg-gray-100 text-xs font-medium text-gray-700">
                                      {v.name}: {v.value}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <button
                                  onClick={() => openVariationEditor(item)}
                                  className="inline-flex items-center px-3 py-2 rounded-lg bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 transition-colors shadow-sm"
                                >
                                  <span className="w-2 h-2 rounded-full bg-white mr-2 animate-pulse"></span>
                                  Select Variations
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        <p className="text-sm sm:text-base font-semibold text-gray-900 whitespace-nowrap">₦{(getItemPrice(item) * item.quantity).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</p>
                      </div>
                      
                      <div className="flex items-center justify-between mt-3">
                        <div className="flex items-center bg-gray-50 border border-gray-200 rounded-lg">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-7 w-7 text-gray-500 hover:text-black rounded-r-none"
                            onClick={() => updateQuantity(item.product.id, item.quantity - 1)}
                          >
                            <Minus className="h-3 w-3" />
                          </Button>
                          <span className="w-6 sm:w-8 flex items-center justify-center text-sm font-medium text-gray-900 select-none">
                            {item.quantity}
                          </span>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-7 w-7 text-gray-500 hover:text-black rounded-l-none"
                            onClick={() => updateQuantity(item.product.id, item.quantity + 1)}
                          >
                            <Plus className="h-3 w-3" />
                          </Button>
                        </div>
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          className="h-7 w-7 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-full"
                          onClick={() => removeFromCart(item.product.id)}
                        >
                          <Trash2 className="h-3 w-3" />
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
                className={`w-full h-14 text-lg rounded-xl shadow-lg transition-transform active:scale-[0.98] ${hasMissingVariations ? 'bg-gray-400 cursor-not-allowed' : 'bg-green-600 hover:bg-green-700 shadow-green-600/20'}`}
                onClick={startCheckout}
                disabled={hasMissingVariations}
              >
                {hasMissingVariations ? 'Select Variations to Checkout' : 'Checkout via WhatsApp'}
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <Dialog open={!!editingVariationsFor} onOpenChange={(open) => !open && setEditingVariationsFor(null)}>
        <DialogContent className="sm:max-w-lg w-[95vw]">
          <DialogHeader>
            <DialogTitle>Select Variations</DialogTitle>
          </DialogHeader>
          <div className="space-y-6 py-6">
            {items.find(i => i.product.id === editingVariationsFor)?.product.variations?.map((variation: ProductVariation, idx: number) => (
              <div key={idx} className="space-y-4">
                <Label className="text-base font-semibold text-gray-900">{variation.name}</Label>
                <div className="flex flex-wrap gap-4">
                  {variation.value?.split(',').map((val: string) => (
                    <button
                      key={val.trim()}
                      onClick={() => {
                        const newVariations = [...tempVariations];
                        const existingIdx = newVariations.findIndex(v => v.name === variation.name);
                        if (existingIdx >= 0) {
                          newVariations[existingIdx] = { name: variation.name, value: val.trim(), priceModifier: variation.priceModifier };
                        } else {
                          newVariations.push({ name: variation.name, value: val.trim(), priceModifier: variation.priceModifier });
                        }
                        setTempVariations(newVariations);
                      }}
                      className={`px-6 py-4 rounded-xl text-lg font-semibold border-2 transition-all duration-200 min-w-[80px] ${
                        tempVariations.find(v => v.name === variation.name && v.value === val.trim())
                          ? 'bg-black text-white border-black shadow-lg scale-105'
                          : 'bg-white text-gray-700 border-gray-300 hover:border-black hover:shadow-md hover:bg-gray-50'
                      }`}
                    >
                      {val.trim()}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingVariationsFor(null)}>Cancel</Button>
            <Button onClick={saveVariations}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
