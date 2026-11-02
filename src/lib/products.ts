import { Product, ProductVariant } from '../types';

type ProductDocument = Omit<Product, 'id' | 'variants' | 'variationAttributes'> & {
  variants?: Array<Partial<ProductVariant> & { size?: string; color?: string }>;
  variationAttributes?: string[];
};

export const normalizeProduct = (id: string, data: ProductDocument): Product => {
  const rawVariants = Array.isArray(data.variants) ? data.variants : [];
  // Product gallery URLs are a color reference for customers, not variation
  // photos. Older saves stamped the cover image onto image-less variations;
  // treat any variant image that is also a gallery image as "no attached
  // image" so those variations retain the current gallery image on click.
  const galleryUrls = new Set(
    [data.imageUrl, ...(Array.isArray(data.images) ? data.images : [])].filter(Boolean),
  );
  const variants = rawVariants.map((variant, index) => {
    const attributes: Record<string, string> = Object.fromEntries(
      Object.entries(variant.attributes || {}).filter(([, value]) => typeof value === 'string' && value.trim()),
    );
    if (Object.keys(attributes).length === 0) {
      if (variant.color) attributes.Color = variant.color;
      if (variant.size) attributes.Size = variant.size;
      if (Object.keys(attributes).length === 0 && variant.label) attributes.Option = variant.label;
    }
    const ownImageUrl = typeof variant.imageUrl === 'string' && !galleryUrls.has(variant.imageUrl) ? variant.imageUrl : '';
    return {
      ...variant,
      id: variant.id || `${id}-variant-${index}`,
      attributes,
      stock: Math.max(0, Math.floor(Number(variant.stock) || 0)),
      imageUrl: ownImageUrl,
    } as ProductVariant;
  });

  const discoveredAttributes = [...new Set(variants.flatMap((variant) => Object.keys(variant.attributes)))];
  const variationAttributes = Array.isArray(data.variationAttributes) && data.variationAttributes.length
    ? data.variationAttributes
    : (discoveredAttributes.length ? discoveredAttributes : (data.variations || []).map((variation) => variation.name).filter(Boolean));

  return { ...data, id, variants, variationAttributes, status: data.status === 'inactive' ? 'inactive' : 'active' } as Product;
};

export const getVariantLabel = (variant: ProductVariant, attributeOrder?: string[]) => {
  const keys = [
    ...(attributeOrder || []),
    ...Object.keys(variant.attributes || {}).filter((key) => !attributeOrder?.includes(key)),
  ];
  return keys
    .filter((key) => variant.attributes?.[key])
    .map((key) => `${key}: ${variant.attributes[key]}`)
    .join(' / ') || variant.label || 'Standard';
};
