export interface ProductVariation {
  name: string;
  value: string;
  priceModifier?: number;
}

export interface ProductVariant {
  id: string;
  attributes: Record<string, string>;
  stock: number;
  imageUrl?: string;
  label?: string;
  size?: string;
  color?: string;
  priceModifier?: number;
  costPrice?: number;
}
export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  costPrice?: number;
  imageUrl: string;
  images?: string[];
  category: string;
  stock: number;
  status?: 'active' | 'inactive';
  isAvailable?: boolean;
  createdAt?: number;
  variationAttributes?: string[];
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
