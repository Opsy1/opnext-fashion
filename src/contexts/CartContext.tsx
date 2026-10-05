import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { collection, onSnapshot, getDocs, doc, setDoc } from 'firebase/firestore';
import { Product, CartItem, ProductVariation, ProductVariant } from '../types';
import { db } from '../lib/firebase';
import { normalizeProduct } from '../lib/products';
import { useAuth } from './AuthContext';

interface CartContextType {
  items: CartItem[];
  addToCart: (product: Product, variations?: ProductVariation[], variant?: ProductVariant) => void;
  removeFromCart: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  updateVariations: (cartItemId: string, variations: ProductVariation[]) => void;
  updateSelectedImage: (cartItemId: string, imageUrl: string) => void;
  clearCart: () => void;
  refreshCartStock: () => Promise<Product[]>;
  total: number;
  isCartOpen: boolean;
  setIsCartOpen: (isOpen: boolean) => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const { user, loading: authLoading } = useAuth();
  const [cartReady, setCartReady] = useState(false);
  const [productCatalogReady, setProductCatalogReady] = useState(false);
  const lastCloudSignature = useRef('');
  const initialCloudLoad = useRef(true);
  const skipNextPersistence = useRef(false);

  const createCartItem = (product: Product, variations: ProductVariation[] = []): CartItem => ({
    id: crypto.randomUUID(),
    product,
    quantity: 1,
    selectedVariations: variations,
  });

  const serialize = (cart: CartItem[]) => cart.map(({ id, product, quantity, selectedVariations, selectedVariant, selectedImage }) => ({
    id, productId: product.id, quantity, selectedVariations: selectedVariations || [],
    selectedVariantId: selectedVariant?.id || null, selectedImage: selectedImage || null,
  }));

  const decodeCloudCart = (data: any): CartItem[] => {
    if (!Array.isArray(data?.items)) return [];
    return data.items.flatMap((entry: any) => {
      const product = cloudProducts.current.get(entry.productId);
      if (!product) return [];
      const selectedVariant = product.variants?.find((variant) => variant.id === entry.selectedVariantId);
      return [{ id: entry.id || crypto.randomUUID(), product, quantity: Math.max(1, Number(entry.quantity) || 1), selectedVariations: Array.isArray(entry.selectedVariations) ? entry.selectedVariations : [], selectedVariant, selectedImage: entry.selectedImage || selectedVariant?.imageUrl || product.imageUrl }];
    });
  };
  const cloudProducts = useRef<Map<string, Product>>(new Map());
  const mergeCart = (local: CartItem[], remote: CartItem[]) => {
    const merged = [...remote];
    local.forEach((item) => {
      const match = merged.find((candidate) => candidate.product.id === item.product.id && candidate.selectedVariant?.id === item.selectedVariant?.id && JSON.stringify(candidate.selectedVariations || []) === JSON.stringify(item.selectedVariations || []));
      if (match) match.quantity += item.quantity;
      else merged.push(item);
    });
    return merged.map((item) => ({ ...item, quantity: Math.min(item.quantity, item.selectedVariant?.stock ?? Number.MAX_SAFE_INTEGER) }));
  };

  const applyLatestProducts = useCallback((products: Product[]) => {
    const latestById = new Map(products.map((product) => [product.id, product]));
    setItems((current) => current.map((item) => {
      const product = latestById.get(item.product.id);
      if (!product) return item;
      const selectedVariant = item.selectedVariant
        ? product.variants?.find((variant) => variant.id === item.selectedVariant?.id)
        : undefined;
      return {
        ...item,
        product,
        selectedVariant,
        selectedImage: selectedVariant?.imageUrl || item.selectedImage || product.imageUrl,
      };
    }));
  }, []);

  useEffect(() => onSnapshot(collection(db, 'products'), (snapshot) => {
    const products = snapshot.docs.map((entry) => normalizeProduct(entry.id, entry.data() as any));
    cloudProducts.current = new Map(products.map((product) => [product.id, product]));
    setProductCatalogReady(true);
    applyLatestProducts(products);
  }, (error) => console.error('Failed to refresh cart inventory:', error)), [applyLatestProducts]);

  const refreshCartStock = useCallback(async () => {
    const snapshot = await getDocs(collection(db, 'products'));
    const products = snapshot.docs.map((entry) => normalizeProduct(entry.id, entry.data() as any));
    applyLatestProducts(products);
    return products;
  }, [applyLatestProducts]);

  useEffect(() => {
    if (authLoading) return;
    skipNextPersistence.current = true;
    if (!user) {
      try {
        const parsed = JSON.parse(localStorage.getItem('cart') || '[]');
        setItems(Array.isArray(parsed) ? parsed.map((item) => ({ ...item, id: item.id || crypto.randomUUID(), selectedVariations: item.selectedVariations || [] })) : []);
      } catch { setItems([]); }
      setCartReady(true);
      lastCloudSignature.current = '';
      return;
    }

    if (!productCatalogReady) return;

    setCartReady(false);
    initialCloudLoad.current = true;
    const cartRef = doc(db, 'carts', user.uid);
    const unsubscribe = onSnapshot(cartRef, async (snapshot) => {
      const remote = decodeCloudCart(snapshot.data());
      const remoteSignature = JSON.stringify(serialize(remote));
      if (initialCloudLoad.current) {
        initialCloudLoad.current = false;
        let local: CartItem[] = [];
        try {
          const parsed = JSON.parse(localStorage.getItem('cart') || '[]');
          if (Array.isArray(parsed)) local = parsed;
        } catch { /* Ignore an invalid guest cart. */ }
        const merged = mergeCart(local, remote);
        const mergedSignature = JSON.stringify(serialize(merged));
        lastCloudSignature.current = remoteSignature;
        setItems(merged);
        setCartReady(true);
        localStorage.removeItem('cart');
        if (mergedSignature !== remoteSignature) {
          lastCloudSignature.current = mergedSignature;
          void setDoc(cartRef, { items: serialize(merged), updatedAt: new Date().toISOString() });
        }
        return;
      }
      if (remoteSignature !== lastCloudSignature.current) {
        lastCloudSignature.current = remoteSignature;
        setItems(remote);
      }
    }, (error) => { console.error('Failed to sync account cart:', error); setCartReady(true); });
    return () => unsubscribe();
  }, [authLoading, user?.uid, productCatalogReady]);

  useEffect(() => {
    if (!cartReady || authLoading) return;
    if (skipNextPersistence.current) {
      skipNextPersistence.current = false;
      return;
    }
    if (!user) {
      localStorage.setItem('cart', JSON.stringify(items));
      return;
    }
    const serialized = serialize(items);
    const signature = JSON.stringify(serialized);
    if (signature === lastCloudSignature.current) return;
    lastCloudSignature.current = signature;
    void setDoc(doc(db, 'carts', user.uid), { items: serialized, updatedAt: new Date().toISOString() })
      .catch((error) => console.error('Failed to save account cart:', error));
  }, [items, cartReady, authLoading, user?.uid]);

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
      return [...prev, {
        ...createCartItem(product, variations || []),
        selectedVariant: variant,
        selectedImage: variant?.imageUrl || product.imageUrl,
      }];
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
    const itemPrice = item.product.price;
    return sum + (itemPrice * item.quantity);
  }, 0);

  return (
    <CartContext.Provider value={{ 
      items, addToCart, removeFromCart, updateQuantity, updateVariations, updateSelectedImage, clearCart, refreshCartStock, total, isCartOpen, setIsCartOpen 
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
