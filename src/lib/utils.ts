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
  
  // Extract a short identifier from the Firebase URL
  const urlParts = firebaseUrl.split('/');
  const fileName = urlParts[urlParts.length - 1].split('?')[0];
  const shortId = fileName.replace(/[^a-zA-Z0-9]/g, '').substring(0, 8);
  
  // Use a shorter, more professional URL format
  return `${window.location.origin}/img/${shortId}`;
};
