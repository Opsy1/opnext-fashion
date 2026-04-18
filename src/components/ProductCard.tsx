import React, { useState, useEffect } from 'react';
import { ShoppingCart, Eye, ChevronLeft, ChevronRight } from 'lucide-react';
import { Product } from '../types';
import { useCart } from '../contexts/CartContext';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";

interface ProductCardProps {
  product: Product;
}

export const ProductCard: React.FC<ProductCardProps> = ({ product }) => {
  const { addToCart } = useCart();
  const [isQuickViewOpen, setIsQuickViewOpen] = useState(false);
  const [currentImageIndex, setCurrentImageIndex] = useState(0);

  const productImages = product.images?.length 
    ? [product.imageUrl, ...product.images]
    : [
        product.imageUrl,
        `https://picsum.photos/seed/${product.id}1/800/800`,
        `https://picsum.photos/seed/${product.id}2/800/800`,
      ];

  useEffect(() => {
    if (isQuickViewOpen) {
      setCurrentImageIndex(0);
    }
  }, [isQuickViewOpen]);

  const nextImage = () => setCurrentImageIndex((prev) => (prev + 1) % productImages.length);
  const prevImage = () => setCurrentImageIndex((prev) => (prev - 1 + productImages.length) % productImages.length);

  return (
    <div className="group relative flex flex-col bg-white rounded-2xl overflow-hidden transition-all duration-300 hover:shadow-[0_8px_30px_rgb(0,0,0,0.06)] border border-gray-100/50">
      <div className="aspect-[4/5] relative overflow-hidden bg-gray-50 flex items-center justify-center">
        <img 
          src={product.imageUrl} 
          alt={product.name} 
          className="object-cover w-full h-full transition-transform duration-700 ease-out group-hover:scale-105"
          referrerPolicy="no-referrer"
        />
        
        {/* Badges Overlays */}
        <div className="absolute top-3 left-3 flex flex-col gap-2 z-10">
          {product.stock <= 5 && product.stock > 0 && (
            <Badge className="bg-orange-500 hover:bg-orange-600 text-white border-none font-semibold shadow-sm delay-100">
              Only {product.stock} left
            </Badge>
          )}
          {product.stock === 0 && (
            <Badge className="bg-gray-900 text-white hover:bg-gray-900 border-none font-semibold shadow-sm">
              Out of stock
            </Badge>
          )}
        </div>

        {/* Hover Actions */}
        <div className="absolute inset-x-0 bottom-0 p-4 opacity-0 translate-y-4 transition-all duration-300 ease-out group-hover:opacity-100 group-hover:translate-y-0 flex gap-2 z-20">
           <Dialog open={isQuickViewOpen} onOpenChange={setIsQuickViewOpen}>
            <DialogTrigger render={<Button variant="secondary" size="icon" className="h-11 w-11 rounded-xl bg-white/90 backdrop-blur-sm hover:bg-white text-gray-900 shadow-sm shrink-0" title="Quick View" />}>
              <Eye className="h-5 w-5" />
            </DialogTrigger>
            <DialogContent className="sm:max-w-[800px] p-0 overflow-hidden rounded-3xl border-none shadow-2xl">
              <div className="flex flex-col md:flex-row h-full max-h-[85vh]">
                <div className="w-full md:w-1/2 aspect-square md:aspect-auto relative bg-gray-50 shrink-0 group/gallery overflow-hidden">
                  <div 
                    className="flex w-full h-full transition-transform duration-500 ease-in-out md:absolute md:inset-0"
                    style={{ transform: `translateX(-${currentImageIndex * 100}%)` }}
                  >
                    {productImages.map((src, index) => (
                      <div key={index} className="w-full h-full flex-shrink-0 relative">
                        <img 
                          src={src} 
                          alt={`${product.name} - view ${index + 1}`} 
                          className="object-cover w-full h-full absolute inset-0"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    ))}
                  </div>
                  
                  {/* Gallery Controls */}
                  <button 
                    onClick={prevImage}
                    className="absolute left-4 top-1/2 -translate-y-1/2 z-20 bg-white/80 hover:bg-white p-2 rounded-full shadow-[0_4px_14px_0_rgb(0,0,0,0.1)] backdrop-blur-sm opacity-0 group-hover/gallery:opacity-100 transition-all duration-300"
                  >
                    <ChevronLeft className="w-5 h-5 text-gray-800" />
                  </button>
                  <button 
                    onClick={nextImage}
                    className="absolute right-4 top-1/2 -translate-y-1/2 z-20 bg-white/80 hover:bg-white p-2 rounded-full shadow-[0_4px_14px_0_rgb(0,0,0,0.1)] backdrop-blur-sm opacity-0 group-hover/gallery:opacity-100 transition-all duration-300"
                  >
                    <ChevronRight className="w-5 h-5 text-gray-800" />
                  </button>

                  {/* Gallery Indicators */}
                  <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 flex gap-1.5 p-2 bg-black/10 backdrop-blur-md rounded-full">
                    {productImages.map((_, index) => (
                      <button
                        key={index}
                        onClick={() => setCurrentImageIndex(index)}
                        className={`h-2 rounded-full transition-all duration-300 shadow-sm ${
                          index === currentImageIndex ? 'w-5 bg-white' : 'w-2 bg-white/60 hover:bg-white/90'
                        }`}
                      />
                    ))}
                  </div>
                </div>
                <div className="w-full md:w-1/2 p-8 md:p-10 flex flex-col overflow-y-auto bg-white">
                  <div className="mb-6">
                    <p className="text-xs font-bold text-gray-400 mb-2 uppercase tracking-widest">{product.category}</p>
                    <DialogTitle className="text-3xl font-bold mb-3 leading-tight tracking-tight text-gray-900">{product.name}</DialogTitle>
                    <p className="text-2xl font-light text-gray-900">₦{product.price.toFixed(2)}</p>
                  </div>
                  
                  <div className="mb-8">
                    <p className="text-base text-gray-500 leading-relaxed font-light">
                      {product.description}
                    </p>
                  </div>
                  
                  <div className="mt-auto pt-8 border-t border-gray-100">
                    <div className="flex items-center justify-between mb-6">
                      <span className="text-sm font-medium text-gray-900">Availability</span>
                      {product.stock > 10 ? (
                        <span className="text-sm font-medium text-green-600 flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-green-500"></span> In Stock ({product.stock})
                        </span>
                      ) : product.stock > 0 ? (
                        <span className="text-sm font-medium text-orange-500 flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-orange-500"></span> Low Stock ({product.stock})
                        </span>
                      ) : (
                        <span className="text-sm font-medium text-red-500 flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-red-500"></span> Out of Stock
                        </span>
                      )}
                    </div>
                    
                    <Button 
                      className="w-full h-12 rounded-xl bg-black text-white hover:bg-gray-800 text-base font-medium shadow-lg shadow-black/10 transition-all active:scale-[0.98]" 
                      onClick={() => {
                        addToCart(product);
                        setIsQuickViewOpen(false);
                      }}
                      disabled={product.stock === 0}
                    >
                      <ShoppingCart className="mr-2 h-5 w-5" />
                      {product.stock === 0 ? 'Out of Stock' : 'Add to Cart'}
                    </Button>
                  </div>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <Button 
            className="flex-1 h-11 rounded-xl bg-black/90 backdrop-blur-sm text-white hover:bg-black font-medium shadow-sm" 
            onClick={() => addToCart(product)}
            disabled={product.stock === 0}
          >
            {product.stock === 0 ? 'Sold Out' : 'Add to Cart'}
          </Button>
        </div>
      </div>

      <div className="p-5 flex flex-col flex-1">
        <p className="text-xs font-semibold text-gray-400 mb-1.5 uppercase tracking-wider">{product.category}</p>
        <div className="flex justify-between items-start gap-4 mb-2">
          <h3 className="font-semibold text-base text-gray-900 leading-tight line-clamp-2 pr-2" title={product.name}>{product.name}</h3>
          <span className="font-medium text-base text-gray-900 whitespace-nowrap mt-0.5">₦{product.price.toFixed(2)}</span>
        </div>
      </div>
    </div>
  );
};
