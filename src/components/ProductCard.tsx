import React, { useRef, useState } from 'react';
import { ShoppingCart, Eye, ChevronLeft, ChevronRight, Package } from 'lucide-react';
import { Product, ProductVariant } from '../types';
import { getVariantLabel } from '../lib/products';
import { useCart } from '../contexts/CartContext';
import { useAuth } from '../contexts/AuthContext';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { toast } from 'sonner';
import { getImageViewerPath } from '../lib/utils';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";

interface ProductCardProps {
  product: Product;
}

export const ProductCard: React.FC<ProductCardProps> = ({ product }) => {
  const { addToCart } = useCart();
  const { user } = useAuth();
  const [isQuickViewOpen, setIsQuickViewOpen] = useState(false);
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const productImages = [...new Set([product.imageUrl, ...(product.images || [])].filter(Boolean))];
  // Only variations that can actually be bought are offered in the shopping area.
  const availableVariants = (product.variants || []).filter((variant) => Number(variant.stock) > 0);
  const selectedVariant = availableVariants.find((variant) => variant.id === selectedVariantId);
  const productDisplayImages = [...new Set([
    ...productImages,
    ...(product.variants || []).map((variant) => variant.imageUrl).filter((image): image is string => !!image),
  ])];

  const isAvailable = product.status !== 'inactive' && availableVariants.length > 0;

  const nextImage = () => setCurrentImageIndex((prev) => (prev + 1) % productDisplayImages.length);
  const prevImage = () => setCurrentImageIndex((prev) => (prev - 1 + productDisplayImages.length) % productDisplayImages.length);

  const SWIPE_THRESHOLD = 50;
  const swipeStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dragOffsetRef = useRef(0);
  const [dragOffsetX, setDragOffsetX] = useState(0);

  const handleSwipeStart = (e: React.PointerEvent) => {
    if (productDisplayImages.length < 2) return;
    swipeStartRef.current = { x: e.clientX, y: e.clientY, moved: false };
    dragOffsetRef.current = 0;
    setDragOffsetX(0);
  };

  const handleSwipeMove = (e: React.PointerEvent) => {
    const start = swipeStartRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!start.moved) {
      if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy)) return;
      start.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    dragOffsetRef.current = dx;
    setDragOffsetX(dx);
  };

  const handleSwipeEnd = () => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    const dx = dragOffsetRef.current;
    dragOffsetRef.current = 0;
    setDragOffsetX(0);
    if (!start?.moved) return;
    if (dx <= -SWIPE_THRESHOLD) nextImage();
    else if (dx >= SWIPE_THRESHOLD) prevImage();
  };

  const handleSwipeCancel = () => {
    swipeStartRef.current = null;
    dragOffsetRef.current = 0;
    setDragOffsetX(0);
  };

  const handleAddToCart = () => {
    if (!user) {
      toast.error('Please sign in to add items to your cart.');
      return;
    }

    if (product.variants?.length) {
      const selectedVariant = availableVariants.find((variant) => variant.id === selectedVariantId);
      if (!selectedVariant) {
        setIsQuickViewOpen(true);
        toast.error('Choose an in-stock size and color first.');
        return;
      }
      addToCart(product, [], selectedVariant);
    } else {
      toast.error('This item needs variation-level inventory setup before it can be sold.');
      return;
    }
    setIsQuickViewOpen(false);
  };

  return (
    <div className="group relative flex flex-col bg-white rounded-2xl overflow-hidden transition-all duration-300 hover:shadow-[0_8px_30px_rgb(0,0,0,0.06)] border border-gray-100/50">
      
      <Dialog open={isQuickViewOpen} onOpenChange={setIsQuickViewOpen}>
        <DialogTrigger 
          nativeButton={false}
          render={<div className="aspect-[4/5] relative overflow-hidden bg-gray-50 flex items-center justify-center cursor-pointer" />}
        >
              {(selectedVariant?.imageUrl || product.imageUrl) ? (
              <img 
                src={selectedVariant?.imageUrl || product.imageUrl}
                alt={product.name} 
                className="object-cover w-full h-full transition-transform duration-700 ease-out group-hover:scale-105 cursor-pointer"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gray-100 text-gray-300">
                <Package className="h-10 w-10" />
              </div>
            )}
            
            {/* Badges Overlays */}
            <div className="absolute top-3 left-3 flex flex-col gap-2 z-10">
              {product.status === 'inactive' && (
                <Badge className="bg-gray-900 text-white hover:bg-gray-900 border-none font-semibold shadow-sm">
                  Inactive
                </Badge>
              )}
              {product.status !== 'inactive' && !product.variants?.length && (
                <Badge className="bg-amber-700 text-white hover:bg-amber-700 border-none font-semibold shadow-sm">
                  Variation setup needed
                </Badge>
              )}
              {product.status !== 'inactive' && !!product.variants?.length && !isAvailable && (
                <Badge className="bg-gray-900 text-white hover:bg-gray-900 border-none font-semibold shadow-sm">
                  Out of stock
                </Badge>
              )}
            </div>

            {/* Quick View Icon Overlay - Visible on desktop hover, hidden on mobile */}
            <div className="absolute inset-0 bg-black/5 opacity-0 group-hover:opacity-100 transition-opacity hidden md:flex items-center justify-center">
               <div className="bg-white/90 backdrop-blur-sm text-gray-900 rounded-full p-3 shadow-lg transform translate-y-4 group-hover:translate-y-0 transition-all duration-300">
                 <Eye className="h-6 w-6" />
               </div>
            </div>
        </DialogTrigger>

        <DialogContent className="sm:max-w-[900px] w-[95vw] p-0 overflow-hidden rounded-3xl border-none shadow-2xl max-h-[90vh]">
          <div className="flex flex-col md:flex-row h-full max-h-[90vh] md:min-h-[550px]">
            <div className="w-full md:w-[55%] h-[50vh] md:min-h-[550px] relative bg-gray-50 flex items-center justify-center shrink-0 group/gallery overflow-hidden">
              <div 
                className="flex w-full h-full transition-transform duration-500 ease-in-out md:absolute md:inset-0 select-none touch-pan-y"
                style={{ 
                  transform: `translateX(calc(-${currentImageIndex * 100}% + ${dragOffsetX}px))`,
                  transitionDuration: dragOffsetX !== 0 ? '0ms' : undefined,
                }}
                onPointerDown={handleSwipeStart}
                onPointerMove={handleSwipeMove}
                onPointerUp={handleSwipeEnd}
                onPointerCancel={handleSwipeCancel}
              >
                 {productDisplayImages.length === 0 && (
                   <div className="w-full h-full flex items-center justify-center text-gray-300">
                     <Package className="h-16 w-16" />
                   </div>
                 )}
                 {productDisplayImages.map((src, index) => (
                   <div key={index} className="w-full h-full flex-shrink-0 relative flex items-center justify-center p-4">
                      <img 
                        src={src} 
                        alt={`${product.name} - view ${index + 1}`} 
                        className="object-contain w-full h-full absolute inset-0 mix-blend-multiply transition-transform duration-700 ease-out hover:scale-110 hover:z-10 cursor-pointer"
                        referrerPolicy="no-referrer"
                        draggable={false}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          window.open(getImageViewerPath(product, src), '_blank');
                        }}
                      />
                   </div>
                 ))}
              </div>
              
              {/* Gallery Controls (only if multiple images) */}
              {productDisplayImages.length > 1 && (
                <>
                  <button 
                    onClick={prevImage}
                    className="absolute left-2 md:left-4 top-1/2 -translate-y-1/2 z-20 bg-white/80 hover:bg-white p-1.5 md:p-3 rounded-full shadow-md backdrop-blur-sm transition-all duration-300"
                  >
                    <ChevronLeft className="w-4 h-4 md:w-5 md:h-5 text-gray-800" />
                  </button>
                  <button 
                    onClick={nextImage}
                    className="absolute right-2 md:right-4 top-1/2 -translate-y-1/2 z-20 bg-white/80 hover:bg-white p-1.5 md:p-3 rounded-full shadow-md backdrop-blur-sm transition-all duration-300"
                  >
                    <ChevronRight className="w-4 h-4 md:w-5 md:h-5 text-gray-800" />
                  </button>

                  {/* Gallery Indicators */}
                  <div className="absolute bottom-4 md:bottom-6 left-1/2 -translate-x-1/2 z-20 flex gap-1.5 p-1.5 md:p-2 bg-black/20 backdrop-blur-md rounded-full">
                    {productDisplayImages.map((_, index) => (
                      <button
                        key={index}
                        onClick={() => setCurrentImageIndex(index)}
                        className={`h-1.5 md:h-2 rounded-full transition-all duration-300 shadow-sm ${
                          index === currentImageIndex ? 'w-4 md:w-6 bg-white' : 'w-1.5 md:w-2 bg-white/60 hover:bg-white/90'
                        }`}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
            
            <div className="w-full md:w-[45%] p-6 md:p-10 flex flex-col overflow-y-auto bg-white flex-1">
              <div className="mb-4 md:mb-6">
                <p className="text-xs font-bold text-gray-400 mb-1 md:mb-2 uppercase tracking-widest">{product.category}</p>
                <DialogTitle className="text-2xl md:text-3xl font-bold mb-2 md:mb-3 leading-tight tracking-tight text-gray-900">{product.name}</DialogTitle>
                <p className="text-xl md:text-2xl font-light text-gray-900">₦{product.price.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</p>
              </div>
              
              <div className="mb-6 md:mb-8 flex-1">
                <p className="text-sm md:text-base text-gray-500 leading-relaxed font-light">
                  {product.description}
                </p>
                {!!availableVariants.length && (
                  <div className="mt-5 space-y-2">
                    <p className="text-sm font-medium text-gray-900">Available size and color</p>
                    <div className="grid grid-cols-1 gap-2">
                      {availableVariants.map((variant: ProductVariant) => (
                        <button
                          key={variant.id}
                          type="button"
                          disabled={product.status === 'inactive'}
                          onClick={() => {
                            setSelectedVariantId(variant.id);
                            const imageIndex = productDisplayImages.indexOf(variant.imageUrl || '');
                            if (imageIndex >= 0) setCurrentImageIndex(imageIndex);
                          }}
                          className={`flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm ${
                            product.status === 'inactive' ? 'cursor-not-allowed border-gray-100 bg-gray-50 text-gray-400' :
                            selectedVariantId === variant.id ? 'border-black bg-gray-50 text-gray-900' : 'border-gray-200 text-gray-700 hover:border-gray-500'
                          }`}
                        >
                          <span>{getVariantLabel(variant, product.variationAttributes)}</span>
                          <span className="shrink-0 text-xs">{product.status === 'inactive' ? 'Unavailable' : `${variant.stock} available`}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              
              <div className="mt-auto pt-4 md:pt-8 border-t border-gray-100 pb-4 md:pb-0">
                <div className="flex items-center justify-between mb-4 md:mb-6">
                      <span className="text-xs md:text-sm font-medium text-gray-900">Availability</span>
                  {product.status === 'inactive' ? (
                    <span className="text-xs md:text-sm font-medium text-gray-500">Inactive</span>
                  ) : !product.variants?.length ? (
                    <span className="text-xs md:text-sm font-medium text-amber-700">Variation setup needed</span>
                  ) : isAvailable ? (
                    <span className="text-xs md:text-sm font-medium text-green-600 flex items-center gap-1.5 md:gap-2">
                      <span className="w-1.5 h-1.5 md:w-2 md:h-2 rounded-full bg-green-500"></span> In Stock
                    </span>
                  ) : (
                    <span className="text-xs md:text-sm font-medium text-red-500 flex items-center gap-1.5 md:gap-2">
                      <span className="w-1.5 h-1.5 md:w-2 md:h-2 rounded-full bg-red-500"></span> Out of Stock
                    </span>
                  )}
                </div>
                
                <Button 
                  className={`w-full h-11 md:h-12 rounded-xl text-sm md:text-base font-medium shadow-lg shadow-black/10 transition-all active:scale-[0.98] ${!isAvailable ? 'bg-gray-300 text-gray-500 cursor-not-allowed' : 'bg-black text-white hover:bg-gray-800'}`}
                  onClick={handleAddToCart}
                  disabled={!isAvailable}
                >
                  <ShoppingCart className="mr-2 h-4 w-4 md:h-5 md:w-5" />
                  {product.status === 'inactive' ? 'Unavailable' : !product.variants?.length ? 'Not Available' : !isAvailable ? 'Out of Stock' : 'Add to Cart'}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <div className="p-4 md:p-5 flex flex-col flex-1">
        <p className="text-[10px] md:text-xs font-semibold text-gray-400 mb-1 md:mb-1.5 uppercase tracking-wider">{product.category}</p>
        <div className="flex flex-col gap-1 mb-3">
          <h3 className="font-semibold text-sm md:text-base text-gray-900 leading-tight line-clamp-2" title={product.name}>{product.name}</h3>
          <span className="font-medium text-sm md:text-base text-gray-900 mt-0.5">₦{product.price.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
          {product.variants?.length ? (
            availableVariants.length ? (
              <span
                className="line-clamp-2 text-xs text-gray-500"
                title={availableVariants.map((variant) => getVariantLabel(variant, product.variationAttributes)).join(', ')}
              >
                Available: {availableVariants.map((variant) => getVariantLabel(variant, product.variationAttributes)).join(', ')}
              </span>
            ) : (
              <span className="text-xs font-medium text-red-500">Out of stock</span>
            )
          ) : (
            <span className="text-xs text-gray-500">Variation setup needed</span>
          )}
        </div>
        
        {/* Always visible Add to Cart button */}
        <div className="mt-auto pt-2 border-t border-gray-50/50">
          <Button 
            className="w-full h-9 md:h-10 rounded-lg bg-black text-white hover:bg-gray-800 font-medium shadow-sm text-xs md:text-sm" 
            onClick={handleAddToCart}
            disabled={!isAvailable}
          >
            <ShoppingCart className="mr-1.5 h-3.5 w-3.5" />
            {product.status === 'inactive' ? 'Unavailable' : !product.variants?.length ? 'Not Available' : !isAvailable ? 'Sold Out' : 'Add to Cart'}
          </Button>
        </div>
      </div>
    </div>
  );
};
