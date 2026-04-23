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
