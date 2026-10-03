export interface ProductVariation {
  name: string;
  value: string;
  priceModifier?: number;
}

export interface ProductVariant {
  id: string;
  label: string;
  size?: string;
  color?: string;
  stock: number;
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
  variants?: ProductVariant[];
}

export interface CartItem {
  id: string;
  product: Product;
  quantity: number;
  selectedVariations?: ProductVariation[];
  selectedVariant?: ProductVariant;
  selectedImage?: string;
}
