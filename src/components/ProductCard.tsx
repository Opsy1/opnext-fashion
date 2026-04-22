import React, { useState, useEffect } from 'react';
import { ShoppingCart, Eye, ChevronLeft, ChevronRight } from 'lucide-react';
import { Product, ProductVariation } from '../types';
import { useCart } from '../contexts/CartContext';
import { useAuth } from '../contexts/AuthContext';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { toast } from 'sonner';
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
  const [selectedVariations, setSelectedVariations] = useState<ProductVariation[]>([]);

  const productImages = product.images && product.images.length > 0 
    ? product.images
    : [product.imageUrl];

  const isAvailable = product.hasOwnProperty('isAvailable') 
    ? product.isAvailable 
    : product.stock > 0;

  useEffect(() => {
    if (isQuickViewOpen) {
      setCurrentImageIndex(0);
      setSelectedVariations([]);
    }
  }, [isQuickViewOpen]);

  const nextImage = () => setCurrentImageIndex((prev) => (prev + 1) % productImages.length);
  const prevImage = () => setCurrentImageIndex((prev) => (prev - 1 + productImages.length) % productImages.length);

  const handleAddToCart = () => {
    if (!user) {
      toast.error('Please sign in to add items to your cart.');
      return;
    }
    if (product.variations && product.variations.length > 0) {
      const missingVar = product.variations.find(v => !selectedVariations.find(s => s.name === v.name));
      if (missingVar) {
        toast.error(`Please select ${missingVar.name}`);
        return;
      }
    }
    addToCart(product, selectedVariations);
    setIsQuickViewOpen(false);
  };

  const updateVariation = (varName: string, varValue: string, priceModifier?: number) => {
    const newVars = selectedVariations.filter(v => v.name !== varName);
    newVars.push({ name: varName, value: varValue, priceModifier });
    setSelectedVariations(newVars);
  };

  return (
    <div className="group relative flex flex-col bg-white rounded-2xl overflow-hidden transition-all duration-300 hover:shadow-[0_8px_30px_rgb(0,0,0,0.06)] border border-gray-100/50">
      
      <Dialog open={isQuickViewOpen} onOpenChange={setIsQuickViewOpen}>
        <DialogTrigger 
          nativeButton={false}
          render={<div className="aspect-[4/5] relative overflow-hidden bg-gray-50 flex items-center justify-center cursor-pointer" />}
        >
            <img 
              src={product.imageUrl} 
              alt={product.name} 
              className="object-cover w-full h-full transition-transform duration-700 ease-out group-hover:scale-105"
              referrerPolicy="no-referrer"
            />
            
            {/* Badges Overlays */}
            <div className="absolute top-3 left-3 flex flex-col gap-2 z-10">
              {!isAvailable && (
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
                className="flex w-full h-full transition-transform duration-500 ease-in-out md:absolute md:inset-0"
                style={{ transform: `translateX(-${currentImageIndex * 100}%)` }}
              >
                {productImages.map((src, index) => (
                  <div key={index} className="w-full h-full flex-shrink-0 relative flex items-center justify-center p-4">
                    <img 
                      src={src} 
                      alt={`${product.name} - view ${index + 1}`} 
                      className="object-contain w-full h-full absolute inset-0 mix-blend-multiply transition-transform duration-700 ease-out hover:scale-110 hover:z-10"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                ))}
              </div>
              
              {/* Gallery Controls (only if multiple images) */}
              {productImages.length > 1 && (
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
                    {productImages.map((_, index) => (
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
              </div>
              
              {product.variations && product.variations.length > 0 && (
                <div className="mb-6 space-y-4">
                  {product.variations.map((variation) => (
                    <div key={variation.name} className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-900 uppercase tracking-wider">{variation.name}</span>
                        {!selectedVariations.find(v => v.name === variation.name) && (
                          <span className="text-[10px] font-medium text-amber-600">Required</span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-3">
                        {variation.value?.split(',').map((val) => {
                          const isSelected = selectedVariations.find(v => v.name === variation.name && v.value === val.trim());
                          return (
                            <button
                              key={val.trim()}
                              onClick={() => updateVariation(variation.name, val.trim(), variation.priceModifier)}
                              className={`px-5 py-3 rounded-xl text-base font-semibold border-2 transition-all duration-200 ${
                                isSelected
                                  ? 'bg-black text-white border-black shadow-lg scale-105'
                                  : 'bg-white text-gray-700 border-gray-300 hover:border-black hover:shadow-md hover:bg-gray-50'
                              }`}
                            >
                              {val.trim()}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              
              <div className="mt-auto pt-4 md:pt-8 border-t border-gray-100 pb-4 md:pb-0">
                <div className="flex items-center justify-between mb-4 md:mb-6">
                  <span className="text-xs md:text-sm font-medium text-gray-900">Availability</span>
                  {isAvailable ? (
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
                  {!isAvailable ? 'Out of Stock' : 'Add to Cart'}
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
        </div>
        
        {/* Always visible Add to Cart button */}
        <div className="mt-auto pt-2 border-t border-gray-50/50">
          <Button 
            className="w-full h-9 md:h-10 rounded-lg bg-black text-white hover:bg-gray-800 font-medium shadow-sm text-xs md:text-sm" 
            onClick={handleAddToCart}
            disabled={!isAvailable}
          >
            <ShoppingCart className="mr-1.5 h-3.5 w-3.5" />
            {!isAvailable ? 'Sold Out' : 'Add to Cart'}
          </Button>
        </div>
      </div>
    </div>
  );
};
