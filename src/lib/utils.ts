import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"
import { Product } from '../types';

/**
 * Combines and merges CSS class names using clsx and tailwind-merge
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Short human-friendly reference for an order or record, e.g. "G7H8I9J0".
 * The app displays this as "Order #G7H8I9J0"; WhatsApp messages reference the
 * same value so staff can match them to the order on the website.
 */
export const getOrderReference = (id: string | undefined | null): string =>
  String(id || '').slice(-8).toUpperCase();

export const getImageViewerPath = (product: Product, imageUrl?: string): string => {
  if (!product?.id) return '';
  
  const images = getProductImageSources(product);
  const resolvedImageUrl = imageUrl || product.imageUrl;
  const imageIndex = Math.max(images.indexOf(resolvedImageUrl), 0);
  
  const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  return `${getSharedProductImagePath(product.id, imageIndex)}?returnTo=${encodeURIComponent(returnTo)}`;
};

/**
 * Converts a Firebase Storage URL to a website image viewer URL
 * This hides the Firebase domain and routes it through the website domain
 */
export const getWebsiteImageUrl = (firebaseUrl: string): string => {
  if (!firebaseUrl) return '';
  
  // Check if this is already a website URL (from a previous conversion)
  if (firebaseUrl.includes('/view-image?url=') || firebaseUrl.includes('/img/')) {
    return firebaseUrl;
  }

  // Fallback to the old viewer if we don't have a product object
  // This is less ideal but necessary for the regex-based shortenUrlsForWhatsApp
  const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  return `${window.location.origin}/view-image?url=${encodeURIComponent(firebaseUrl)}&returnTo=${encodeURIComponent(returnTo)}`;
};

/**
 * Shortens long URLs for WhatsApp sharing by using the website domain
 * Replaces Firebase storage URLs with website-based image URLs
 */
export const shortenUrlsForWhatsApp = (text: string): string => {
  // Match Firebase storage URLs and replace them with website URLs
  const firebaseUrlRegex = /https:\/\/firebasestorage\.googleapis\.com\/v[0-9]+\/b\/[^\s]+/g;
  
  return text.replace(firebaseUrlRegex, (match) => {
    return getWebsiteImageUrl(match);
  });
};

export const getProductImageSources = (product: Product): string[] => {
  const galleryImages = (product.images || []).filter(Boolean);

  if (galleryImages.length === 0) {
    return product.imageUrl ? [product.imageUrl] : [];
  }

  if (product.imageUrl && !galleryImages.includes(product.imageUrl)) {
    return [product.imageUrl, ...galleryImages];
  }

  return galleryImages;
};

export const getSharedProductImagePath = (productId: string, imageIndex = 0): string => {
  const safeImageIndex = Number.isFinite(imageIndex) && imageIndex > 0 ? Math.floor(imageIndex) : 0;

  if (safeImageIndex === 0) {
    return `/img/${encodeURIComponent(productId)}`;
  }

  return `/img/${encodeURIComponent(productId)}/${safeImageIndex + 1}`;
};

/**
 * Creates a simplified short URL for WhatsApp sharing
 * Generates a short, clean URL that resolves the image through the website
 */
export const createShortImageLink = (product: Product, imageUrl?: string): string => {
  if (!product.id) return '';
  const images = getProductImageSources(product);
  const selectedImage = imageUrl || product.imageUrl;
  const imageIndex = images.indexOf(selectedImage);

  // Variant images may not be included in the product gallery, so keep those
  // as direct links instead of redirecting to the gallery's first image.
  if (imageIndex < 0 && selectedImage) return selectedImage;

  return `${window.location.origin}${getSharedProductImagePath(product.id, imageIndex)}`;
};
