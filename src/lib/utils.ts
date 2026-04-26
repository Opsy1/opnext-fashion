import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

/**
 * Combines and merges CSS class names using clsx and tailwind-merge
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Converts a Firebase Storage URL to a website image viewer URL
 * This shortens the URL and routes it through the website domain
 */
export const getWebsiteImageUrl = (firebaseUrl: string): string => {
  if (!firebaseUrl) return '';
  
  // Check if this is already a website URL (from a previous conversion)
  if (firebaseUrl.includes('/view-image?url=')) {
    return firebaseUrl;
  }
  
  // Encode the Firebase URL and create a website viewer URL
  const encodedUrl = encodeURIComponent(firebaseUrl);
  return `${window.location.origin}/view-image?url=${encodedUrl}`;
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

/**
 * Creates a simplified short URL for WhatsApp sharing
 * Generates a short, clean URL that redirects to the image
 */
export const createShortImageLink = (firebaseUrl: string): string => {
  if (!firebaseUrl) return '';
  
  // Generate a more reliable short ID using a hash of the URL
  let hash = 0;
  for (let i = 0; i < firebaseUrl.length; i++) {
    const char = firebaseUrl.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  
  // Convert to positive hex string and take first 8 characters
  const shortId = Math.abs(hash).toString(16).substring(0, 8);
  
  // Use a shorter, more professional URL format
  return `${window.location.origin}/img/${shortId}`;
};
