export interface ProductVariation {
  name: string;
  value: string;
  priceModifier?: number;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  images?: string[];
  category: string;
  stock: number;
  isAvailable?: boolean;
  createdAt?: number;
  variations?: ProductVariation[];
}

export interface CartItem {
  id: string;
  product: Product;
  quantity: number;
  selectedVariations?: ProductVariation[];
  selectedImage?: string;
}
