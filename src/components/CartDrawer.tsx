import React, { useState } from 'react';
import { Minus, Plus, Trash2, ShoppingBag } from 'lucide-react';
import { toast } from 'sonner';
import { useCart } from '../contexts/CartContext';
import { useAuth } from '../contexts/AuthContext';
import { ProductVariation, CartItem } from '../types';
import { getVariantLabel } from '../lib/products';
import { BankAccount, enabledBankAccounts, findBankAccount, normalizeBankAccounts } from '../lib/payment-accounts';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { createShortImageLink, getImageViewerPath, getProductImageSources } from '../lib/utils';
import { collection, addDoc, doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "./ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";


const NAIRA_SYMBOL = '\u20A6';
const BULLET_SYMBOL = '\u2022';

export const CartDrawer = () => {
  const { items, isCartOpen, setIsCartOpen, updateQuantity, updateVariations, updateSelectedImage, removeFromCart, total, clearCart } = useCart();
  const { user } = useAuth();
  const [editingVariationsFor, setEditingVariationsFor] = useState<string | null>(null);
  const [tempVariations, setTempVariations] = useState<ProductVariation[]>([]);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const paymentDetails = findBankAccount(bankAccounts, selectedAccountId) || { bankName: '', accountName: '', accountNumber: '' };

  const getMissingVariationNames = (item: CartItem, selectedVariations = item.selectedVariations || []) => {
    if (item.product.variants?.length) return [];
    const requiredVariations = item.product.variations || [];

    return requiredVariations
      .filter((variation) => !selectedVariations.some((selected) => selected.name === variation.name && selected.value))
      .map((variation) => variation.name);
  };

  const itemsMissingVariations = items.filter((item) => getMissingVariationNames(item).length > 0);
  const itemsMissingVariants = items.filter((item) => !item.product.variants?.length || (
    !item.selectedVariant || item.selectedVariant.stock < item.quantity
  ));
  const hasMissingVariations = itemsMissingVariations.length > 0;
  const hasCheckoutIssues = hasMissingVariations || itemsMissingVariants.length > 0;
  const editingItem = items.find((item) => item.id === editingVariationsFor) || null;

  const openVariationEditor = (item: CartItem) => {
    setTempVariations(item.selectedVariations ? [...item.selectedVariations] : []);
    setEditingVariationsFor(item.id);
  };

  const closeVariationEditor = () => {
    setEditingVariationsFor(null);
    setTempVariations([]);
  };

  const saveVariations = () => {
    if (!editingVariationsFor || !editingItem) {
      return;
    }

    const missingVariationNames = getMissingVariationNames(editingItem, tempVariations);
    if (missingVariationNames.length > 0) {
      toast.error(`Please select ${missingVariationNames.join(', ')} for ${editingItem.product.name}.`);
      return;
    }

    updateVariations(editingVariationsFor, tempVariations);
    closeVariationEditor();
    toast.success('Variation saved.');
  };

  const getItemPrice = (item: CartItem) => {
    return item.product.price;
  };

  const startCheckout = async () => {
    if (items.length === 0) return;
    if (itemsMissingVariations.length > 0) {
      const firstItem = itemsMissingVariations[0];
      const missingNames = getMissingVariationNames(firstItem);
      toast.error(`${firstItem.product.name} requires ${missingNames.join(', ')}. Please select the variation in your cart.`);
      openVariationEditor(firstItem);
      return;
    }

    const invalidVariantItem = items.find((item) => !item.product.variants?.length || (
      !item.selectedVariant ||
      !item.product.variants.some((variant) => variant.id === item.selectedVariant?.id && variant.stock >= item.quantity)
    ));
    if (invalidVariantItem) {
      toast.error(`${invalidVariantItem.product.name} needs an available size/color selection with enough stock.`);
      return;
    }

    try {
      const settings = await getDoc(doc(db, 'storeSettings', 'payment'));
      const accounts = settings.exists() ? enabledBankAccounts(normalizeBankAccounts(settings.data())) : [];
      setBankAccounts(accounts);
      setSelectedAccountId(accounts[0]?.id || '');
      setIsCartOpen(false);
      setPaymentDialogOpen(true);
    } catch (error) {
      console.error('Failed to load payment details:', error);
      toast.error('Could not load payment instructions. Please try again.');
    }
  };

  const submitOrder = async () => {
    const whatsappWindow = window.open('about:blank', '_blank');
    if (!whatsappWindow) {
      toast.error('Allow pop-ups to continue to WhatsApp.');
      return;
    }
    setSubmittingOrder(true);
    try {
      const order = await addDoc(collection(db, 'orders'), {
        userId: user?.uid || 'guest',
        email: user?.email || '',
        items: items.map((item) => ({
          productId: item.product.id || 'unknown',
          name: item.product.name || 'Unknown Product',
          price: getItemPrice(item) || 0,
          quantity: item.quantity || 1,
          imageUrl: item.selectedImage || item.product.imageUrl || null,
          variantId: item.selectedVariant?.id || null,
          variantAttributes: item.selectedVariant?.attributes || {},
          variantLabel: item.selectedVariant ? getVariantLabel(item.selectedVariant, item.product.variationAttributes) : null,
        })),
        total,
        paymentMethod: 'bank_transfer',
        paymentAccountId: selectedAccountId || null,
        paymentAccountName: selectedAccountId ? `${paymentDetails.bankName} · ${paymentDetails.accountNumber}` : null,
        paymentStatus: 'awaiting_confirmation',
        createdAt: new Date(),
        status: 'pending',
      });

      let cartText = `*New Order Request*\n\nOrder reference: ${order.id}\nPayment: Bank transfer (awaiting confirmation)\n\n`;
      items.forEach((item) => {
        const itemPrice = getItemPrice(item);
        const variantText = item.selectedVariant ? ` - ${getVariantLabel(item.selectedVariant, item.product.variationAttributes)}` : '';
        cartText += `${BULLET_SYMBOL} ${item.product.name}${variantText} (x${item.quantity}) - ${NAIRA_SYMBOL}${(itemPrice * item.quantity).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\n`;
        if (item.selectedVariations?.length) {
          const variationText = item.selectedVariations.map((variation) => `${variation.name}: ${variation.value}`).join(', ');
          cartText += `  Variations: ${variationText}\n`;
        }
        const selectedImage = item.selectedImage || item.product.imageUrl;
        if (selectedImage) cartText += `  Image: ${createShortImageLink(item.product, selectedImage)}\n`;
      });

      cartText += `\n*Subtotal:* ${NAIRA_SYMBOL}${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      cartText += `\n\n*Transfer details*\nBank: ${paymentDetails.bankName || 'Please provide'}\nAccount name: ${paymentDetails.accountName || 'Please provide'}\nAccount number: ${paymentDetails.accountNumber || 'Please provide'}`;
      if (bankAccounts.length > 1) cartText += `\n\nPaid into: ${paymentDetails.bankName} (${paymentDetails.accountNumber})`;
      const sellerPhoneNumber = '+2348157332883';
      whatsappWindow.location.href = `https://wa.me/${sellerPhoneNumber}?text=${encodeURIComponent(cartText)}`;
      setPaymentDialogOpen(false);
      clearCart();
    } catch (error) {
      whatsappWindow.close();
      console.error('Failed to save order:', error);
      toast.error('Could not save your order. Please try again.');
    } finally {
      setSubmittingOrder(false);
    }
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
                {items.map((item) => {
                  const missingVariationNames = getMissingVariationNames(item);
                  const hasMissingItemVariations = missingVariationNames.length > 0;

                  return (
                    <div
                      key={item.id}
                      className={`flex space-x-4 rounded-2xl border p-4 shadow-sm ${
                        hasMissingItemVariations ? 'border-amber-200 bg-amber-50/40' : 'border-gray-100 bg-white'
                      }`}
                    >
                      <div className="h-20 w-16 sm:h-24 sm:w-20 rounded-xl overflow-hidden bg-gray-50 flex-shrink-0 cursor-pointer" onClick={() => window.open(getImageViewerPath(item.product, item.selectedImage || item.product.imageUrl), '_blank')}>
                         <img
                           src={item.selectedImage || item.product.imageUrl}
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
                            {item.selectedVariant && (
                              <span className="mt-2 inline-flex rounded-md bg-gray-100 px-2 py-1 text-xs font-medium text-gray-700">
                                {getVariantLabel(item.selectedVariant, item.product.variationAttributes)}
                              </span>
                            )}
                            {!item.product.variants?.length && item.product.variations && item.product.variations.length > 0 && (
                              <div className="mt-2 space-y-2">
                                {item.selectedVariations && item.selectedVariations.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {item.selectedVariations.map((variation, index) => (
                                      <span key={index} className="inline-flex items-center px-2 py-0.5 rounded-md bg-gray-100 text-xs font-medium text-gray-700">
                                        {variation.name}: {variation.value}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {hasMissingItemVariations ? (
                                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
                                    <p className="text-xs font-semibold text-amber-800">
                                      Please select: {missingVariationNames.join(', ')}
                                    </p>
                                    <button
                                      onClick={() => openVariationEditor(item)}
                                      className="mt-2 inline-flex items-center px-3 py-2 rounded-lg bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 transition-colors shadow-sm"
                                    >
                                      <span className="w-2 h-2 rounded-full bg-white mr-2 animate-pulse"></span>
                                      Select Variations
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => openVariationEditor(item)}
                                    className="inline-flex items-center px-3 py-2 rounded-lg bg-gray-100 text-gray-800 text-sm font-semibold hover:bg-gray-200 transition-colors"
                                  >
                                    Change Variations
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          <p className="text-sm sm:text-base font-semibold text-gray-900 whitespace-nowrap">
                            {NAIRA_SYMBOL}{(getItemPrice(item) * item.quantity).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </p>
                        </div>

                        <div className="flex items-center justify-between mt-3">
                          <div className="flex items-center bg-gray-50 border border-gray-200 rounded-lg">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-gray-500 hover:text-black rounded-r-none"
                              onClick={() => updateQuantity(item.id, item.quantity - 1)}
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
                              disabled={!!item.selectedVariant && item.quantity >= item.selectedVariant.stock}
                              onClick={() => updateQuantity(item.id, item.quantity + 1)}
                            >
                              <Plus className="h-3 w-3" />
                            </Button>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-full"
                            onClick={() => removeFromCart(item.id)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                        {getProductImageSources(item.product).length > 1 && (
                          <div className="mt-4 border-t border-gray-100 pt-3">
                            <p className="text-xs text-gray-500 mb-2 font-medium">Select Color/Pattern</p>
                            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
                              {getProductImageSources(item.product).map((imgUrl, idx) => (
                                <button
                                  key={idx}
                                  onClick={() => updateSelectedImage(item.id, imgUrl)}
                                  className={`relative h-12 w-12 flex-shrink-0 rounded-md overflow-hidden border-2 transition-all ${
                                    (item.selectedImage || item.product.imageUrl) === imgUrl
                                      ? 'border-black ring-2 ring-black ring-offset-1'
                                      : 'border-transparent hover:border-gray-300'
                                  }`}
                                >
                                  <img
                                    src={imgUrl}
                                    alt={`Option ${idx + 1}`}
                                    className="h-full w-full object-cover"
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {items.length > 0 && (
            <div className="px-6 py-6 bg-white border-t border-gray-100">
              <div className="space-y-3 mb-6 font-medium text-sm text-gray-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{NAIRA_SYMBOL}{total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-gray-500">
                  <span>Shipping</span>
                  <span>Calculated with seller</span>
                </div>
                <div className="flex justify-between text-xl font-bold text-gray-900 pt-3 border-t border-gray-100 mt-3 border-dashed">
                  <span>Total Option</span>
                  <span>{NAIRA_SYMBOL}{total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              </div>

              {hasCheckoutIssues && (
                <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
                  Select a required option and make sure its available stock covers your quantity.
                </p>
              )}

              <Button
                className={`w-full h-14 text-lg rounded-xl shadow-lg transition-transform active:scale-[0.98] ${
                  hasCheckoutIssues
                    ? 'bg-amber-500 hover:bg-amber-600 shadow-amber-500/20'
                    : 'bg-green-600 hover:bg-green-700 shadow-green-600/20'
                }`}
                onClick={startCheckout}
              >
                {hasCheckoutIssues ? 'Review Cart Options' : 'Continue to Bank Transfer'}
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <Dialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Bank transfer</DialogTitle>
            <DialogDescription>Choose the account you will transfer to, then send your order request to the seller on WhatsApp. The order stays pending until payment and availability are confirmed.</DialogDescription>
          </DialogHeader>
          {bankAccounts.length > 1 && <div className="space-y-1">
            <Label htmlFor="checkoutBankAccount">Pay into</Label>
            <select id="checkoutBankAccount" value={selectedAccountId} onChange={(event) => setSelectedAccountId(event.target.value)} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm">
              {bankAccounts.map((account) => <option key={account.id} value={account.id}>{account.bankName} · {account.accountNumber}{account.accountName ? ` (${account.accountName})` : ''}</option>)}
            </select>
          </div>}
          <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
            <div className="flex justify-between gap-4"><span className="text-gray-500">Bank</span><span className="text-right font-medium">{paymentDetails.bankName || 'Not configured'}</span></div>
            <div className="flex justify-between gap-4"><span className="text-gray-500">Account name</span><span className="text-right font-medium">{paymentDetails.accountName || 'Not configured'}</span></div>
            <div className="flex justify-between gap-4"><span className="text-gray-500">Account number</span><span className="text-right font-medium">{paymentDetails.accountNumber || 'Not configured'}</span></div>
            <div className="flex justify-between gap-4 border-t border-gray-200 pt-3 font-semibold"><span>Total</span><span>{NAIRA_SYMBOL}{total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>
          </div>
          {bankAccounts.length === 0 && <p className="text-sm text-amber-700">The seller has not finished setting up bank details. Contact them in WhatsApp before transferring.</p>}
          {bankAccounts.length > 1 && <p className="text-xs text-gray-500">Payments received in any account are confirmed against this order, so double-check the account number before transferring.</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submittingOrder} onClick={() => { setPaymentDialogOpen(false); setIsCartOpen(true); }}>Back to cart</Button>
            <Button type="button" disabled={submittingOrder || bankAccounts.length === 0} onClick={() => void submitOrder()} className="bg-green-700 text-white hover:bg-green-800">{submittingOrder ? 'Saving order...' : 'Send order to WhatsApp'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editingVariationsFor} onOpenChange={(open) => !open && closeVariationEditor()}>
        <DialogContent className="sm:max-w-lg w-[95vw]">
          <DialogHeader>
            <DialogTitle>
              {editingItem ? `Select Variations for ${editingItem.product.name}` : 'Select Variations'}
            </DialogTitle>
            <DialogDescription>Choose every required option before checkout.</DialogDescription>
          </DialogHeader>
          <div className="space-y-6 py-6">
            {editingItem?.product.variations?.map((variation, index) => (
              <div key={index} className="space-y-4">
                <Label className="text-base font-semibold text-gray-900">{variation.name}</Label>
                <div className="flex flex-wrap gap-4">
                  {variation.value?.split(',').map((value) => {
                    const trimmedValue = value.trim();
                    const isSelected = !!tempVariations.find(
                      (selectedVariation) => selectedVariation.name === variation.name && selectedVariation.value === trimmedValue
                    );

                    return (
                      <button
                        key={trimmedValue}
                        onClick={() => {
                          const updatedVariations = [...tempVariations];
                          const existingIndex = updatedVariations.findIndex((selectedVariation) => selectedVariation.name === variation.name);

                          if (existingIndex >= 0) {
                            updatedVariations[existingIndex] = {
                              name: variation.name,
                              value: trimmedValue,
                              priceModifier: variation.priceModifier,
                            };
                          } else {
                            updatedVariations.push({
                              name: variation.name,
                              value: trimmedValue,
                              priceModifier: variation.priceModifier,
                            });
                          }

                          setTempVariations(updatedVariations);
                        }}
                        className={`px-6 py-4 rounded-xl text-lg font-semibold border-2 transition-all duration-200 min-w-[80px] ${
                          isSelected
                            ? 'bg-black text-white border-black shadow-lg scale-105'
                            : 'bg-white text-gray-700 border-gray-300 hover:border-black hover:shadow-md hover:bg-gray-50'
                        }`}
                      >
                        {trimmedValue}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeVariationEditor}>Cancel</Button>
            <Button onClick={saveVariations}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
