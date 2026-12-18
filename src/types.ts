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

export interface StoreLocation {
  id: string;
  name: string;
  code?: string;
  status: 'active' | 'inactive';
  isDefault?: boolean;
  sortOrder?: number;
  createdAt?: any;
  updatedAt?: any;
  createdBy?: string;
  updatedBy?: string;
}

export interface StockAllocation {
  locationId: string;
  locationName?: string;
  quantity: number;
}

export interface LocationInventory {
  id: string;
  locationId: string;
  productId: string;
  variants?: Record<string, number>;
  legacyStock?: number;
  updatedAt?: any;
  updatedBy?: string;
  updatedByName?: string;
}
