import React, { useEffect, useState } from 'react';
import { collection, getDocs, query, orderBy, QueryDocumentSnapshot, DocumentData } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Product } from '../types';
import { normalizeProduct } from '../lib/products';

const shopHeroImages = [
  "https://images.unsplash.com/photo-1593030761757-71fae45fa0e7?auto=format&fit=crop&w=2000&q=80",
  "https://images.unsplash.com/photo-1603252109303-2751441dd157?auto=format&fit=crop&w=2000&q=80",
  "https://images.unsplash.com/photo-1594938298603-c8148c4dae35?auto=format&fit=crop&w=2000&q=80",
  "https://images.unsplash.com/photo-1551488831-00ddcb6c6bd3?auto=format&fit=crop&w=2000&q=80"
];
import { ProductCard } from '../components/ProductCard';
import { normalizeCategoryName } from '../lib/categories';
import { Input } from '../components/ui/input';
import { Button } from '../components/ui/button';
import { Search, ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';

export const Shop = () => {
  const [products, setProducts] = useState<Product[]>([]);
  const [storeCategories, setStoreCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [currentPage, setCurrentPage] = useState(1);
  const [sortOrder, setSortOrder] = useState<'newest' | 'price-low' | 'price-high'>('newest');
  const [currentShopImage, setCurrentShopImage] = useState(0);

  const nextImage = () => {
    setCurrentShopImage((prev) => (prev + 1) % shopHeroImages.length);
  };

  const prevImage = () => {
    setCurrentShopImage((prev) => (prev - 1 + shopHeroImages.length) % shopHeroImages.length);
  };

  useEffect(() => {
    const timer = setInterval(nextImage, 6000);
    return () => clearInterval(timer);
  }, []);

  const PRODUCTS_PER_PAGE = 12;

  useEffect(() => {
    window.scrollTo(0, 0);
    const fetchProducts = async () => {
      try {
        const q = query(
          collection(db, 'products'),
          orderBy('createdAt', 'desc')
        );
        const [querySnapshot, categorySnapshot] = await Promise.all([
          getDocs(q),
          getDocs(collection(db, 'categories')),
        ]);
        const managedCategories = categorySnapshot.docs.map((snapshot) => String(snapshot.data().name || '').trim()).filter(Boolean);
        const categoryByKey = new Map(managedCategories.map((name) => [normalizeCategoryName(name), name]));
        const categoryById = new Map(categorySnapshot.docs.map((snapshot) => [snapshot.id, String(snapshot.data().name || '').trim()]));
        const productsData = querySnapshot.docs.map((snapshot) => {
          const product = normalizeProduct(snapshot.id, snapshot.data() as any);
          const categoryId = String(snapshot.data().categoryId || '');
          return { ...product, category: categoryById.get(categoryId) || categoryByKey.get(normalizeCategoryName(product.category || '')) || product.category };
        }).filter((product) => product.status !== 'inactive');
        const names = [...managedCategories];
        for (const product of productsData) {
          const name = String(product.category || '').trim();
          if (name && !names.some((existing) => normalizeCategoryName(existing) === normalizeCategoryName(name))) names.push(name);
        }
        setStoreCategories(names.sort((left, right) => left.localeCompare(right)));
        setProducts(productsData);
      } catch (error: any) {
        console.error("Error fetching products:", error);
        if (error?.code === 'permission-denied' || (error instanceof Error && error.message.includes('Missing or insufficient permissions'))) {
          toast.error("Firebase Rules Error: You don't have permission to read products. Update your Firestore Rules to allow read access.", { duration: 8000 });
        } else if (error instanceof Error && error.message.includes('the client is offline')) {
          toast.error("Firebase connection is offline. Reconnecting...");
        } else {
          toast.error(`Failed to load products: ${error?.message || 'Check console'}`);
        }
        // Fallback to empty array if Firebase is not configured or fails
        setProducts([]);
      } finally {
        setLoading(false);
      }
    };

    fetchProducts();
  }, []);

  // Reset page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, activeCategory]);

  const categories = ['All', ...storeCategories];

  const filteredProducts = products.filter(product => {
    const matchesSearch = product.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      product.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = activeCategory === 'All' || normalizeCategoryName(product.category || '') === normalizeCategoryName(activeCategory);
    return matchesSearch && matchesCategory;
  }).sort((left, right) => sortOrder === 'price-low'
    ? left.price - right.price
    : sortOrder === 'price-high'
      ? right.price - left.price
      : 0);

  const totalPages = Math.ceil(filteredProducts.length / PRODUCTS_PER_PAGE);
  const paginatedProducts = filteredProducts.slice(
    (currentPage - 1) * PRODUCTS_PER_PAGE,
    currentPage * PRODUCTS_PER_PAGE
  );

  return (
    <div className="flex-1 bg-white min-h-screen pt-8 pb-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="shop-hero relative mb-10 overflow-hidden rounded-3xl px-6 py-10 sm:px-10 sm:py-12">
          <div className="shop-hero-carousel">
            {shopHeroImages.map((img, idx) => (
              <img
                key={idx}
                className={`shop-hero-photo ${idx === currentShopImage ? "active" : ""}`}
                src={img}
                alt="Rich men's clothing"
              />
            ))}
          </div>
          <div className="shop-hero-photo-shade" aria-hidden="true" />
          <button type="button" className="shop-hero-nav prev" onClick={prevImage} aria-label="Previous image">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <button type="button" className="shop-hero-nav next" onClick={nextImage} aria-label="Next image">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
          <div className="shop-hero-indicators">
            {shopHeroImages.map((_, idx) => (
              <button
                key={idx}
                className={`shop-hero-indicator ${idx === currentShopImage ? "active" : ""}`}
                onClick={() => setCurrentShopImage(idx)}
                aria-label={`Go to image ${idx + 1}`}
              />
            ))}
          </div>
          <div className="relative z-10 max-w-2xl">
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.22em] text-gray-500">Opnext Style A� Shop</p>
            <h1 className="text-4xl font-bold tracking-tight text-gray-900 sm:text-5xl">Find your next favourite.</h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-gray-600">Browse the collection, choose your preferred option, and see live availability before adding it to your cart.</p>
          </div>
        </div>

        <div className="mb-6 flex flex-col gap-5" id="categories">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex overflow-x-auto pb-4 -mx-4 px-4 sm:mx-0 sm:px-0 gap-3 no-scrollbar flex-1">
              {categories.map((category) => (
                <button
                  key={category}
                  onClick={() => setActiveCategory(category)}
                  className={`whitespace-nowrap px-6 py-2.5 rounded-full text-sm font-medium transition-all duration-300 ${activeCategory === category
                      ? 'bg-black text-white shadow-md transform scale-105'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-gray-900'
                    }`}
                >
                  {category}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-80 shrink-0">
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
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <p className="text-sm text-gray-600"><span className="font-semibold text-gray-900">{filteredProducts.length}</span> {filteredProducts.length === 1 ? 'item' : 'items'}{activeCategory !== 'All' ? ` in ${activeCategory}` : ''}</p>
            <label className="flex items-center gap-2 text-sm text-gray-600"><SlidersHorizontal className="h-4 w-4" /><span>Sort</span><select aria-label="Sort products" value={sortOrder} onChange={(event) => setSortOrder(event.target.value as typeof sortOrder)} className="h-10 rounded-lg border border-gray-200 bg-white px-3 font-medium text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black"><option value="newest">Recommended</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></label>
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
            <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
              {paginatedProducts.map(product => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-10 border-t border-gray-100 mt-10">
                <Button
                  onClick={() => {
                    setCurrentPage(prev => Math.max(prev - 1, 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  disabled={currentPage === 1}
                  variant="outline"
                  className="rounded-full px-5 py-5 text-sm shadow-sm hover:bg-gray-50 border-gray-200"
                >
                  <ChevronLeft className="mr-1.5 h-4 w-4" />
                  Previous
                </Button>

                <div className="hidden sm:flex items-center gap-2">
                  {Array.from({ length: totalPages }).map((_, i) => (
                    <button
                      key={i + 1}
                      onClick={() => {
                        setCurrentPage(i + 1);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className={`h-10 w-10 rounded-full flex items-center justify-center text-sm font-medium transition-colors ${currentPage === i + 1
                          ? 'bg-black text-white'
                          : 'bg-white text-gray-600 hover:bg-gray-100'
                        }`}
                    >
                      {i + 1}
                    </button>
                  ))}
                </div>

                <div className="sm:hidden text-sm font-medium text-gray-600">
                  Page {currentPage} of {totalPages}
                </div>

                <Button
                  onClick={() => {
                    setCurrentPage(prev => Math.min(prev + 1, totalPages));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  disabled={currentPage === totalPages}
                  variant="outline"
                  className="rounded-full px-5 py-5 text-sm shadow-sm hover:bg-gray-50 border-gray-200"
                >
                  Next
                  <ChevronRight className="ml-1.5 h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
