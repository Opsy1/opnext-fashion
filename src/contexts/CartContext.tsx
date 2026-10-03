import React, { createContext, useContext, useState, useEffect } from 'react';
import { Product, CartItem, ProductVariation, ProductVariant } from '../types';

interface CartContextType {
  items: CartItem[];
  addToCart: (product: Product, variations?: ProductVariation[], variant?: ProductVariant) => void;
  removeFromCart: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  updateVariations: (cartItemId: string, variations: ProductVariation[]) => void;
  updateSelectedImage: (cartItemId: string, imageUrl: string) => void;
  clearCart: () => void;
  total: number;
  isCartOpen: boolean;
  setIsCartOpen: (isOpen: boolean) => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);

  const createCartItem = (product: Product, variations: ProductVariation[] = []): CartItem => ({
    id: crypto.randomUUID(),
    product,
    quantity: 1,
    selectedVariations: variations,
  });

  useEffect(() => {
    const savedCart = localStorage.getItem('cart');
    if (savedCart) {
      try {
        const parsedCart = JSON.parse(savedCart);

        if (Array.isArray(parsedCart)) {
          setItems(
            parsedCart.map((item) => ({
              ...item,
              id: item.id || crypto.randomUUID(),
              selectedVariations: item.selectedVariations || [],
            }))
          );
        }
      } catch (e) {
        console.error('Failed to parse cart', e);
      }
    }
  }, []);

  useEffect(() => {
    localStorage.setItem('cart', JSON.stringify(items));
  }, [items]);

  const addToCart = (product: Product, variations?: ProductVariation[], variant?: ProductVariant) => {
    setItems(prev => {
      const variationKey = JSON.stringify(variations || []);
      const existing = prev.find(item =>
        item.product.id === product.id &&
        item.selectedVariant?.id === variant?.id &&
        JSON.stringify(item.selectedVariations || []) === variationKey
      );
      if (existing) {
        const maxStock = variant?.stock;
        if (maxStock !== undefined && existing.quantity >= maxStock) return prev;
        return prev.map(item =>
          item.id === existing.id
            ? { ...item, quantity: Math.min(item.quantity + 1, maxStock ?? Number.MAX_SAFE_INTEGER) }
            : item
        );
      }
      return [...prev, { ...createCartItem(product, variations || []), selectedVariant: variant }];
    });
    setIsCartOpen(true);
  };

  const removeFromCart = (cartItemId: string) => {
    setItems(prev => prev.filter(item => item.id !== cartItemId));
  };

  const updateQuantity = (cartItemId: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(cartItemId);
      return;
    }
    setItems(prev => prev.map(item => {
      if (item.id !== cartItemId) return item;
      const maxStock = item.selectedVariant?.stock;
      return { ...item, quantity: Math.min(quantity, maxStock ?? Number.MAX_SAFE_INTEGER) };
    }));
  };

  const updateVariations = (cartItemId: string, variations: ProductVariation[]) => {
    setItems(prev => prev.map(item => 
      item.id === cartItemId ? { ...item, selectedVariations: variations } : item
    ));
  };

  const updateSelectedImage = (cartItemId: string, imageUrl: string) => {
    setItems(prev => prev.map(item => 
      item.id === cartItemId ? { ...item, selectedImage: imageUrl } : item
    ));
  };

  const clearCart = () => {
    setItems([]);
  };

  const total = items.reduce((sum, item) => {
    let itemPrice = item.product.price + (item.selectedVariant?.priceModifier || 0);
    if (item.selectedVariations) {
      item.selectedVariations.forEach(v => {
        if (v.priceModifier) {
          itemPrice += v.priceModifier;
        }
      });
    }
    return sum + (itemPrice * item.quantity);
  }, 0);

  return (
    <CartContext.Provider value={{ 
      items, addToCart, removeFromCart, updateQuantity, updateVariations, updateSelectedImage, clearCart, total, isCartOpen, setIsCartOpen 
    }}>
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
};
