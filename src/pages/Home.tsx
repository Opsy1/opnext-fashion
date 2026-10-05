import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { collection, getDocs, query, orderBy } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Product } from '../types';
import { normalizeProduct } from '../lib/products';
import { ProductCard } from '../components/ProductCard';
import { Button } from '../components/ui/button';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';

import { useAuth } from '../contexts/AuthContext';
import { toast } from 'sonner';

const heroImages = [
  "https://images.unsplash.com/photo-1593030761757-71fae45fa0e7?q=80&w=2671&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1490114538077-0a7f8cb49891?q=80&w=2670&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1603252109303-2751441dd157?q=80&w=2670&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1441984904996-e0b6ba687e04?q=80&w=2670&auto=format&fit=crop"
];

export const Home = () => {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  // Carousel state
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const [touchEnd, setTouchEnd] = useState<number | null>(null);

  const nextImage = () => setCurrentImageIndex((prev) => (prev + 1) % heroImages.length);
  const prevImage = () => setCurrentImageIndex((prev) => (prev - 1 + heroImages.length) % heroImages.length);

  // Auto-advance carousel
  useEffect(() => {
    const timer = setInterval(() => {
      nextImage();
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const onTouchStart = (e: React.TouchEvent) => {
    setTouchEnd(null);
    setTouchStart(e.targetTouches[0].clientX);
  };

  const onTouchMove = (e: React.TouchEvent) => setTouchEnd(e.targetTouches[0].clientX);

  const onTouchEnd = () => {
    if (!touchStart || !touchEnd) return;
    const distance = touchStart - touchEnd;
    const isLeftSwipe = distance > 50;
    const isRightSwipe = distance < -50;
    
    if (isLeftSwipe) nextImage();
    if (isRightSwipe) prevImage();
  };

  // Handle hash scrolling
  useEffect(() => {
    if (location.hash) {
      const id = location.hash.replace('#', '');
      const element = document.getElementById(id);
      if (element) {
        setTimeout(() => {
          element.scrollIntoView({ behavior: 'smooth' });
        }, 100); // slight delay to ensure render
      }
    } else {
      window.scrollTo(0, 0);
    }
  }, [location.hash]);

  useEffect(() => {
    const fetchProducts = async () => {
      try {
        const q = query(collection(db, 'products'), orderBy('createdAt', 'desc'));
        const querySnapshot = await getDocs(q);
        const productsData = querySnapshot.docs.map((snapshot) => normalizeProduct(snapshot.id, snapshot.data() as any));
        setProducts(productsData.filter((product) => product.status !== 'inactive'));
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

  return (
    <div className="flex-1 bg-white">
      {/* Hero Section */}
      <div 
        className="relative overflow-hidden bg-gray-50 h-[85vh] min-h-[600px] flex items-center group"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        <div className="absolute inset-0 z-0">
          <div 
            className="flex w-full h-full transition-transform duration-1000 ease-in-out"
            style={{ transform: `translateX(-${currentImageIndex * 100}%)` }}
          >
            {heroImages.map((src, index) => (
              <div key={index} className="w-full h-full flex-shrink-0 relative">
                <img 
                  src={src} 
                  alt={`Hero background ${index + 1}`} 
                  className="w-full h-full object-cover object-center opacity-[0.85]"
                />
              </div>
            ))}
          </div>
          <div className="absolute inset-0 bg-gradient-to-r from-white/95 via-white/70 to-transparent"></div>
        </div>

        {/* Carousel Controls */}
        <button 
          onClick={prevImage}
          className="absolute left-4 top-1/2 -translate-y-1/2 z-20 bg-white/50 hover:bg-white p-2 rounded-full shadow-md backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-all duration-300 md:block hidden"
        >
          <ChevronLeft className="w-6 h-6 text-gray-800" />
        </button>
        <button 
          onClick={nextImage}
          className="absolute right-4 top-1/2 -translate-y-1/2 z-20 bg-white/50 hover:bg-white p-2 rounded-full shadow-md backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-all duration-300 md:block hidden"
        >
          <ChevronRight className="w-6 h-6 text-gray-800" />
        </button>

        {/* Carousel Indicators */}
        <div className="absolute bottom-6 left-1/2 -translate-y-1/2 -translate-x-1/2 z-20 flex gap-2">
          {heroImages.map((_, index) => (
            <button
              key={index}
              onClick={() => setCurrentImageIndex(index)}
              className={`w-2 h-2 rounded-full transition-all duration-300 ${
                index === currentImageIndex ? 'w-6 bg-black' : 'bg-gray-400 hover:bg-gray-600'
              }`}
            />
          ))}
        </div>
        
        <div className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 w-full">
          <div className="max-w-2xl space-y-8">
            <div className="inline-flex items-center rounded-full border border-gray-200 bg-white/60 backdrop-blur-md px-4 py-2 text-sm font-medium text-gray-900 shadow-sm">
              <span className="flex h-2.5 w-2.5 rounded-full bg-green-500 mr-2.5 animate-pulse"></span>
              The Opnext edit
            </div>
            <h1 className="text-5xl md:text-7xl lg:text-8xl font-bold tracking-tighter text-gray-900 leading-[1.05]">
              Elevate your <br/> everyday life.
            </h1>
            <p className="text-lg md:text-xl text-gray-700 font-light leading-relaxed max-w-xl">
              Discover our curated collection of premium essentials designed to stand the test of time and enhance your daily routine.
            </p>
            <div className="flex flex-col sm:flex-row gap-4 pt-6">
              <Button size="lg" className="bg-black text-white hover:bg-gray-800 rounded-full h-14 px-8 text-base shadow-xl shadow-black/10 transition-transform duration-300 hover:scale-[1.02]" onClick={() => navigate('/shop')}>
                Shop Collection <ArrowRight className="ml-2 h-5 w-5" />
              </Button>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 pt-2 text-sm font-medium text-gray-700">
              <span>Live size and color availability</span>
              <span>Sign in to track your orders</span>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-24" id="featured">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-8 mb-12">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl">New Arrivals</h2>
            <p className="mt-4 text-gray-500 text-lg">The latest additions to our collection.</p>
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center items-center py-32">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-black"></div>
          </div>
        ) : products.length === 0 ? (
          <div className="text-center py-32 bg-gray-50 rounded-3xl border border-gray-100 border-dashed">
            <h3 className="mt-2 text-xl font-semibold text-gray-900">No products found</h3>
            <p className="mt-2 text-gray-500">Check back soon for new arrivals.</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-12 mb-12">
              {products.slice(0, 8).map(product => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
            <div className="text-center">
              <Button size="lg" className="bg-black text-white hover:bg-gray-800 rounded-full h-14 px-10 text-base shadow-xl shadow-black/10 transition-transform duration-300 hover:scale-[1.02]" onClick={() => navigate('/shop')}>
                View All <ArrowRight className="ml-2 h-5 w-5" />
              </Button>
            </div>
          </>
        )}
      </div>
      
      {/* About Section */}
      <div id="about" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-24 border-t border-gray-100 mt-20">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-16 items-center">
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-gray-900 sm:text-4xl mb-6">About Opnext Style</h2>
            <p className="text-lg text-gray-600 max-w-2xl">
              Founded on the principles of quality, simplicity, and modern elegance, Opnext Style is your premium destination for curated essentials.
            </p>
            <p className="text-lg text-gray-500 leading-relaxed mb-8">
              We believe that fashion should be effortless but significant. Every piece in our collection is carefully selected to empower your everyday life, combining timeless aesthetics with contemporary trends.
            </p>
            <div className="grid grid-cols-2 gap-8 pt-4 border-t border-gray-100">
              <div>
                <h4 className="text-2xl font-bold text-gray-900 mb-2">High Quality</h4>
                <p className="text-sm text-gray-500">Premium materials crafted to stand the test of time.</p>
              </div>
              <div>
                <h4 className="text-2xl font-bold text-gray-900 mb-2">Sustainable</h4>
                <p className="text-sm text-gray-500">Ethically sourced essentials for a better tomorrow.</p>
              </div>
            </div>
          </div>
          <div className="relative h-[500px] rounded-3xl overflow-hidden shadow-2xl">
            <img 
              src="https://images.unsplash.com/photo-1551488831-00ddcb6c6bd3?q=80&w=2670&auto=format&fit=crop" 
              alt="Menswear clothing rack with suits, jackets, and shirts" 
              className="absolute inset-0 w-full h-full object-cover object-center"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
