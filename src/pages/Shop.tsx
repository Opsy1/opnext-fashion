import React, { useEffect, useState } from 'react';
import { collection, getDocs, query, orderBy, limit, startAfter, QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Product } from '../types';
import { ProductCard } from '../components/ProductCard';
import { Input } from '../components/ui/input';
import { Button } from '../components/ui/button';
import { Search, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

export const Shop = () => {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData, DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(true);

  const PRODUCTS_PER_PAGE = 8;

  useEffect(() => {
    window.scrollTo(0, 0);
    const fetchProducts = async () => {
      try {
        const q = query(
          collection(db, 'products'), 
          orderBy('createdAt', 'desc'),
          limit(PRODUCTS_PER_PAGE)
        );
        const querySnapshot = await getDocs(q);
        const productsData = querySnapshot.docs.map(doc => ({
          id: doc.id,
          ...doc.data()
        })) as Product[];
        setProducts(productsData);
        
        if (querySnapshot.docs.length > 0) {
          setLastDoc(querySnapshot.docs[querySnapshot.docs.length - 1]);
        }
        if (querySnapshot.docs.length < PRODUCTS_PER_PAGE) {
          setHasMore(false);
        }
      } catch (error: any) {
        console.error("Error fetching products:", error);
        if (error?.code === 'permission-denied' || (error instanceof Error && error.message.includes('Missing or insufficient permissions'))) {
           toast.error("Firebase Rules Error: You don't have permission to read products. Update your Firestore Rules to allow read access.", { duration: 8000 });
        } else if (error instanceof Error && error.message.includes('the client is offline')) {
           toast.error("Firebase connection is offline. Reconnecting...");
        } else {
           toast.error(`Failed to load products: ${error?.message || 'Check console'}`);
        }
        // Fallback dummy data if Firebase is not configured or fails
        setProducts([
          {
            id: '1',
            name: 'Premium Wireless Headphones',
            description: 'High-quality noise-canceling wireless headphones with 30-hour battery life.',
            price: 299.99,
            imageUrl: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=800&q=80',
            category: 'Electronics',
            stock: 15
          },
          {
            id: '2',
            name: 'Minimalist Watch',
            description: 'Elegant minimalist watch with leather strap and water resistance.',
            price: 129.50,
            imageUrl: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=800&q=80',
            category: 'Accessories',
            stock: 8
          },
          {
            id: '3',
            name: 'Smart Home Speaker',
            description: 'Voice-controlled smart speaker with premium sound quality and deep bass.',
            price: 149.00,
            imageUrl: 'https://images.unsplash.com/photo-1589003071595-f14d73aa46ab?w=800&q=80',
            category: 'Electronics',
            stock: 0
          },
          {
            id: '4',
            name: 'Leather Weekend Bag',
            description: 'Handcrafted genuine leather duffel bag perfect for short trips.',
            price: 245.00,
            imageUrl: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=800&q=80',
            category: 'Travel',
            stock: 3
          },
          {
            id: '5',
            name: 'Mechanical Keyboard',
            description: 'Tenkeyless mechanical keyboard with RGB backlighting and tactile switches.',
            price: 109.99,
            imageUrl: 'https://images.unsplash.com/photo-1595225476474-87563907a212?w=800&q=80',
            category: 'Electronics',
            stock: 22
          },
          {
            id: '6',
            name: 'Ceramic Coffee Mug',
            description: 'Artisan hand-thrown ceramic mug. Microwave and dishwasher safe.',
            price: 24.50,
            imageUrl: 'https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?w=800&q=80',
            category: 'Home',
            stock: 45
          }
        ]);
      } finally {
        setLoading(false);
      }
    };

    fetchProducts();
  }, []);

  const loadMoreProducts = async () => {
    if (!lastDoc || !hasMore) return;
    setLoadingMore(true);
    try {
      const q = query(
        collection(db, 'products'), 
        orderBy('createdAt', 'desc'),
        startAfter(lastDoc),
        limit(PRODUCTS_PER_PAGE)
      );
      const querySnapshot = await getDocs(q);
      const newProducts = querySnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Product[];
      
      setProducts(prev => [...prev, ...newProducts]);
      
      if (querySnapshot.docs.length > 0) {
        setLastDoc(querySnapshot.docs[querySnapshot.docs.length - 1]);
      }
      if (querySnapshot.docs.length < PRODUCTS_PER_PAGE) {
        setHasMore(false);
      }
    } catch(error) {
      console.error("Error fetching more products:", error);
      toast.error("Failed to load more products");
    } finally {
      setLoadingMore(false);
    }
  };

  const categories = ['All', ...Array.from(new Set(products.map(p => p.category)))];

  const filteredProducts = products.filter(product => {
    const matchesSearch = product.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          product.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = activeCategory === 'All' || product.category === activeCategory;
    return matchesSearch && matchesCategory;
  });

  return (
    <div className="flex-1 bg-white min-h-screen pt-8 pb-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-12">
          <h1 className="text-4xl font-bold tracking-tight text-gray-900 sm:text-5xl mb-4">All Products</h1>
          <p className="text-lg text-gray-500">Discover our complete collection of premium essentials.</p>
        </div>
        
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-10" id="categories">
          <div className="flex overflow-x-auto pb-4 -mx-4 px-4 sm:mx-0 sm:px-0 gap-3 no-scrollbar flex-1">
            {categories.map((category) => (
              <button
                key={category}
                onClick={() => setActiveCategory(category)}
                className={`whitespace-nowrap px-6 py-2.5 rounded-full text-sm font-medium transition-all duration-300 ${
                  activeCategory === category
                    ? 'bg-black text-white shadow-md transform scale-105'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-gray-900'
                }`}
              >
                {category}
              </button>
            ))}
          </div>
          
          <div className="relative w-full md:w-80 shrink-0">
            <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
              <Search className="h-4 w-4 text-gray-400" />
            </div>
            <Input
              type="text"
              placeholder="Search products..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-11 h-12 w-full rounded-full border-gray-200 bg-gray-50/50 focus-visible:ring-black shadow-sm"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center items-center py-32">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-black"></div>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="text-center py-32 bg-gray-50 rounded-3xl border border-gray-100 border-dashed">
            <h3 className="mt-2 text-xl font-semibold text-gray-900">No products found</h3>
            <p className="mt-2 text-gray-500">We couldn't find anything matching "{searchQuery}".</p>
            <Button 
              variant="outline" 
              className="mt-6 rounded-full"
              onClick={() => {
                setSearchQuery('');
                setActiveCategory('All');
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="space-y-12">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-8 gap-y-12">
              {filteredProducts.map(product => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
            
            {hasMore && filteredProducts.length > 0 && searchQuery === '' && activeCategory === 'All' && (
              <div className="flex justify-center pt-8 border-t border-gray-100">
                <Button 
                  onClick={loadMoreProducts} 
                  disabled={loadingMore}
                  size="lg"
                  variant="outline"
                  className="rounded-full px-8 py-6 text-base shadow-sm hover:bg-gray-50 bg-white"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                      Loading more...
                    </>
                  ) : (
                    "Load More Products"
                  )}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
