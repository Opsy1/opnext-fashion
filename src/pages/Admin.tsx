import React, { useEffect, useState } from 'react';
import { collection, getDocs, addDoc, deleteDoc, deleteField, doc, onSnapshot, runTransaction, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { auth, db, storage, storagePathPrefix } from '../lib/firebase';
import { Product, ProductVariation, ProductVariant, StoreLocation } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { Link, Navigate } from 'react-router-dom';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Plus, Pencil, Trash2, Box, Tag, RefreshCw, ClipboardList, BarChart3, TrendingUp, ShoppingCart, CreditCard, Users, LayoutDashboard, Truck, Store, Menu, X, Eye, Landmark, Power, Share2, ChevronLeft, ChevronRight, ChevronDown, Search, Download } from 'lucide-react';
import { toast } from 'sonner';
import { getImageViewerPath } from '../lib/utils';
import { AdminOperations } from '../components/AdminOperations';
import { AdminNotifications } from '../components/AdminNotifications';
import { getVariantLabel, normalizeProduct } from '../lib/products';
import { categoryDocumentId, normalizeCategoryName } from '../lib/categories';
import { migrateToLocations, transferStock } from '../lib/sales';

type AdminSection = 'overview' | 'orders' | 'locations' | 'inventory' | 'categories' | 'purchases' | 'sales' | 'pos' | 'payments' | 'staff' | 'vendors' | 'customers' | 'reports' | 'settings';

const VARIATION_OPTIONS = ['Size', 'Color'];
const quantityOf = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0));
const stockMapOf = (value: unknown) => {
  const result: Record<string, number> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [variantId, stock] of Object.entries(value as Record<string, unknown>)) result[variantId] = quantityOf(stock);
  return result;
};
const transferTimestamp = (value: unknown) => {
  const candidate = value as { toDate?: () => Date; seconds?: number } | undefined;
  if (typeof candidate?.toDate === 'function') return candidate.toDate().getTime();
  return Number(candidate?.seconds || candidate || 0);
};
const formatTransferTimestamp = (value: unknown) => {
  const timestamp = transferTimestamp(value);
  return timestamp ? new Date(timestamp).toLocaleString() : '';
};

type LocationStockRow = { productId: string; productName: string; variantId: string; label: string; stock: number };
type StockTransferRecord = {
  id: string;
  productName?: string;
  variantLabel?: string;
  quantity?: number;
  fromLocationName?: string;
  toLocationName?: string;
  note?: string;
  createdByName?: string;
  createdAt?: unknown;
};

export const Admin = () => {
  const { user, isAdmin, canAccessAdmin, canSell, canApproveOrders, canSplitOrders } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminSection>(canAccessAdmin && !isAdmin ? 'orders' : 'overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(isAdmin ? 'Workspace' : canSell ? 'Store operations' : 'Fulfillment');
  const [inventorySearch, setInventorySearch] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [purchaseCosts, setPurchaseCosts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [variantImageFiles, setVariantImageFiles] = useState<Record<string, File>>({});
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imagesToDelete, setImagesToDelete] = useState<string[]>([]);
  const [newVariationName, setNewVariationName] = useState('');
  const [viewingProduct, setViewingProduct] = useState<Product | null>(null);
  const [isOutOfStockDialogOpen, setIsOutOfStockDialogOpen] = useState(false);
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [locations, setLocations] = useState<StoreLocation[]>([]);
  const [locationDraft, setLocationDraft] = useState({ name: '', code: '', status: 'active' as 'active' | 'inactive' });
  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [transferDraft, setTransferDraft] = useState({ productId: '', variantId: '', fromLocationId: '', toLocationId: '', quantity: '1', note: '' });
  const [transferBusy, setTransferBusy] = useState(false);
  const [locationStockLocationId, setLocationStockLocationId] = useState('');
  const [locationStock, setLocationStock] = useState<LocationStockRow[]>([]);
  const [transfers, setTransfers] = useState<StockTransferRecord[]>([]);
  const [categoryDraft, setCategoryDraft] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [shareSelectedIds, setShareSelectedIds] = useState<string[]>([]);
  const [shareQueue, setShareQueue] = useState<Product[]>([]);
  const [shareIndex, setShareIndex] = useState(0);
  const [shareBusy, setShareBusy] = useState(false);
  const [sharePreparing, setSharePreparing] = useState(false);
  const [preparedShareFiles, setPreparedShareFiles] = useState<File[]>([]);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);

  const selectedShareProducts = products.filter((product) => shareSelectedIds.includes(product.id));
  const currentShareProduct = shareQueue[shareIndex];
  const currentShareVariants = currentShareProduct?.status !== 'inactive'
    ? (currentShareProduct?.variants || []).filter((variant) => Number(variant.stock) > 0)
    : [];
  const currentShareImageSelections: Array<{ imageUrl: string; variantId?: string }> = currentShareProduct
    ? [...new Map((currentShareVariants.length
      ? currentShareVariants.map((variant) => ({ imageUrl: variant.imageUrl || currentShareProduct.imageUrl, variantId: variant.id }))
      : (currentShareProduct.status !== 'inactive' && Number(currentShareProduct.stock) > 0
        ? (currentShareProduct.images?.length ? currentShareProduct.images : [currentShareProduct.imageUrl]).map((imageUrl) => ({ imageUrl }))
        : []))
      .filter((entry) => entry.imageUrl)
      .map((entry) => [entry.imageUrl, entry])).values()]
    : [];
  const activeLocations = locations.filter((location) => location.status !== 'inactive');
  const defaultLocationId = activeLocations.find((location) => location.isDefault)?.id || activeLocations[0]?.id || '';
  const stockViewLocationId = locationStockLocationId || defaultLocationId;
  const locationNameById = (locationId: string) => locations.find((location) => location.id === locationId)?.name || 'the selected location';
  const currentShareImages = currentShareImageSelections.map((entry) => entry.imageUrl);
  const currentShareText = currentShareProduct
    ? `${currentShareProduct.name}\nPrice: ₦${Number(currentShareProduct.price).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currentShareVariants.length ? `\nAvailable: ${currentShareVariants.map((variant) => getVariantLabel(variant, currentShareProduct.variationAttributes)).join(', ')}` : ''}`
    : '';
  const shareImageRequestKey = currentShareImageSelections.map((entry) => `${entry.variantId || ''}:${entry.imageUrl}`).join('|');

  useEffect(() => {
    if (!shareDialogOpen || !currentShareProduct || !currentShareImageSelections.length) {
      setPreparedShareFiles([]);
      setSharePreparing(false);
      return;
    }
    let cancelled = false;
    const prepareShareImages = async () => {
      setPreparedShareFiles([]);
      setSharePreparing(true);
      try {
        const user = auth.currentUser;
        if (!user) throw new Error('Sign in again before sharing product photos.');
        const token = await user.getIdToken();
        const files: File[] = [];
        for (let index = 0; index < currentShareImageSelections.length; index += 1) {
          const selection = currentShareImageSelections[index];
          const params = new URLSearchParams({ productId: currentShareProduct.id, imageUrl: selection.imageUrl });
          if (selection.variantId) params.set('variantId', selection.variantId);
          const response = await fetch(`https://europe-west1-lamlastore.cloudfunctions.net/shareProductImage?${params.toString()}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!response.ok) throw new Error((await response.text()) || 'Could not load an in-stock product photo.');
          const blob = await response.blob();
          const extension = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
          files.push(new File([blob], `${currentShareProduct.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${index + 1}.${extension}`, { type: blob.type || 'image/jpeg' }));
        }
        if (!cancelled) setPreparedShareFiles(files);
      } catch (error) {
        if (!cancelled) {
          console.error('Could not prepare product photos for WhatsApp:', error);
          toast.error(error instanceof Error ? error.message : 'Could not prepare this product for sharing.');
        }
      } finally {
        if (!cancelled) setSharePreparing(false);
      }
    };
    void prepareShareImages();
    return () => { cancelled = true; };
  }, [shareDialogOpen, currentShareProduct?.id, shareIndex, shareImageRequestKey]);

  const openShareQueue = () => {
    const eligible = selectedShareProducts.filter((product) => product.status !== 'inactive' && (product.variants?.some((variant) => Number(variant.stock) > 0) || (!product.variants?.length && Number(product.stock) > 0)));
    if (!eligible.length) {
      toast.error('Select at least one active product that is in stock.');
      return;
    }
    setShareQueue(eligible);
    setShareIndex(0);
    setShareDialogOpen(true);
  };

  const shareCurrentProduct = () => {
    if (!currentShareProduct || sharePreparing || !preparedShareFiles.length) return;
    if (navigator.canShare?.({ files: preparedShareFiles }) && navigator.share) {
      setShareBusy(true);
      navigator.share({ files: preparedShareFiles, text: currentShareText, title: currentShareProduct.name })
        .then(() => toast.success('Shared. Move to the next product when ready.'))
        .catch((error: unknown) => {
          if (!(error instanceof DOMException && error.name === 'AbortError')) {
            console.error('Could not share product to WhatsApp:', error);
            toast.error(error instanceof Error ? error.message : 'Could not share this product.');
          }
        })
        .finally(() => setShareBusy(false));
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(currentShareText)}`, '_blank');
      toast.info('WhatsApp opened with the product details. Attach the in-stock photos shown here before sending.');
    }
  };

  const totalStock = products.reduce((sum, product) => sum + (product.variants || []).reduce((variantSum, variant) => variantSum + Math.max(0, Number(variant.stock) || 0), 0), 0);
  const legacyStock = products.reduce((sum, product) => sum + (!product.variants?.length ? Math.max(0, Number(product.stock) || 0) : 0), 0);
  const skuCount = products.reduce((sum, product) => sum + (product.variants?.length || 0), 0);
  const lowStockCount = products.reduce((sum, product) => sum + (product.variants || []).filter((variant) => Number(variant.stock) > 0 && Number(variant.stock) <= 3).length, 0);
  const outOfStockProducts = products.filter((product) => product.variants?.length
    ? product.variants.every((variant) => Number(variant.stock) <= 0)
    : (product.hasOwnProperty('isAvailable') ? !product.isAvailable : product.stock === 0));
  const outOfStockCount = outOfStockProducts.length;

  const inventoryQuery = inventorySearch.trim().toLowerCase();
  const filteredProducts = inventoryQuery
    ? products.filter((product) => {
      const haystack = [
        product.id,
        product.name,
        product.description,
        product.category,
        product.status,
        product.price,
        product.costPrice,
        product.stock,
        ...(product.variationAttributes || []),
        ...(product.variants || []).flatMap((variant) => [
          variant.id,
          variant.label,
          variant.stock,
          getVariantLabel(variant, product.variationAttributes),
          ...Object.values(variant.attributes || {}),
        ]),
      ]
        .filter((value) => value !== undefined && value !== null)
        .join(' ')
        .toLowerCase();
      return haystack.includes(inventoryQuery);
    })
    : products;

  const exportInventory = () => {
    const columns = ['Product', 'Description', 'Category', 'Status', 'Cost', 'Selling price', 'Margin', 'Variation lines', 'Variants / SKUs'];
    const rows = products.map((product) => {
      const unitCost = purchaseCosts[product.id] ?? product.costPrice;
      const margin = unitCost === undefined ? '' : product.price - unitCost;
      const status = !product.variants?.length
        ? 'Variation setup needed'
        : product.status === 'inactive'
          ? 'Inactive'
          : (product.variants.some((variant) => Number(variant.stock) > 0) ? 'In stock' : 'Out of stock');
      const variants = (product.variants || []).map((variant) => `${getVariantLabel(variant, product.variationAttributes)} (${Number(variant.stock) || 0})`).join('; ');
      return [product.name, product.description || '', product.category || '', status, unitCost ?? '', product.price ?? '', margin, product.variants?.length || 0, variants];
    });
    const csv = [columns, ...rows].map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `inventory-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    price: '',
    costPrice: '',
    imageUrl: '',
    images: [] as string[],
    category: '',
    status: 'active' as 'active' | 'inactive',
    isAvailable: true,
    stockLocationId: '',
    variationAttributes: [] as string[],
    variations: [] as ProductVariation[],
    variants: [] as ProductVariant[]
  });

  useEffect(() => {
    fetchProducts();
  }, []);

  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, 'locations'), (snapshot) => {
      const next = snapshot.docs
        .map((entry) => ({ ...(entry.data() as Partial<StoreLocation>), id: entry.id }) as StoreLocation)
        .sort((left, right) => Number(Boolean(right.isDefault)) - Number(Boolean(left.isDefault))
          || Number(left.sortOrder || 0) - Number(right.sortOrder || 0)
          || left.name.localeCompare(right.name));
      setLocations(next);
      const defaultId = next.find((location) => location.isDefault)?.id || next.find((location) => location.status !== 'inactive')?.id || '';
      setFormData((current) => ({ ...current, stockLocationId: current.stockLocationId || defaultId }));
      setTransferDraft((current) => ({
        ...current,
        fromLocationId: current.fromLocationId || defaultId,
        toLocationId: current.toLocationId || next.find((location) => location.id !== defaultId)?.id || '',
      }));
    }, (error) => {
      console.warn('Could not load store locations:', error);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!stockViewLocationId) {
      setLocationStock([]);
      return;
    }
    const unsubscribe = onSnapshot(collection(db, 'locations', stockViewLocationId, 'inventory'), (snapshot) => {
      const rows: LocationStockRow[] = [];
      for (const entry of snapshot.docs) {
        const data = entry.data();
        const product = products.find((candidate) => candidate.id === entry.id);
        const productName = product?.name || String(data.productId || entry.id);
        const variantStocks = stockMapOf(data.variants);
        const entries = Object.entries(variantStocks);
        if (entries.length === 0) {
          rows.push({ productId: entry.id, productName, variantId: '', label: 'Standard', stock: quantityOf(data.legacyStock) });
          continue;
        }
        for (const [variantId, stock] of entries) {
          const variant = product?.variants?.find((candidate) => candidate.id === variantId);
          rows.push({
            productId: entry.id,
            productName,
            variantId,
            label: variant ? (variant.label || getVariantLabel(variant, product?.variationAttributes || [])) : variantId,
            stock,
          });
        }
      }
      setLocationStock(rows.sort((left, right) => left.productName.localeCompare(right.productName) || left.label.localeCompare(right.label)));
    }, (error) => {
      console.warn('Could not load location stock:', error);
    });
    return unsubscribe;
  }, [stockViewLocationId, products]);

  useEffect(() => {
    if (!isAdmin) {
      setTransfers([]);
      return;
    }
    const unsubscribe = onSnapshot(collection(db, 'stockTransfers'), (snapshot) => {
      const next = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })) as StockTransferRecord[];
      setTransfers(next.sort((left, right) => transferTimestamp(right.createdAt) - transferTimestamp(left.createdAt)).slice(0, 10));
    }, (error) => {
      console.warn('Could not load stock transfers:', error);
    });
    return unsubscribe;
  }, [isAdmin]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sidebarOpen]);

  const fetchProducts = async () => {
    try {
      const [querySnapshot, categorySnapshot] = await Promise.all([
        getDocs(collection(db, 'products')),
        getDocs(collection(db, 'categories')),
      ]);
      const productsData = querySnapshot.docs.map((snapshot) => normalizeProduct(snapshot.id, snapshot.data() as any));
      // Show the newest items first so freshly added products are easy to spot.
      const createdAtValue = (value: any) => value?.toDate ? value.toDate().getTime() : new Date(value || 0).getTime();
      productsData.sort((left, right) => createdAtValue(right.createdAt) - createdAtValue(left.createdAt));
      setCategories(categorySnapshot.docs.map((snapshot) => ({ id: snapshot.id, name: String(snapshot.data().name || '') })).filter((entry) => entry.name).sort((left, right) => left.name.localeCompare(right.name)));
      setProducts(productsData);
    } catch (error: any) {
      console.error("Error fetching products:", error);
      setProducts([]); // Prevent crashing if map fails
      if (error?.code === 'permission-denied' || (error instanceof Error && error.message.includes('Missing or insufficient permissions'))) {
        toast.error("Firebase Rules Error: You don't have permission to read products. Update your Firestore Rules to allow read access.", { duration: 8000 });
      } else if (error instanceof Error && error.message.includes('the client is offline')) {
        toast.error("Firebase connection is timed out. Reconnecting...");
      } else {
        toast.error(`Failed to load products: ${error?.message || 'Check console'}`);
      }
    } finally {
      setLoading(false);
    }
  };

  const saveCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = categoryDraft.trim().replace(/\s+/g, ' ');
    const id = categoryDocumentId(name);
    if (!name || !id) {
      toast.error('Enter a category name using letters or numbers.');
      return;
    }
    setSavingCategory(true);
    try {
      const editingCategory = categories.find((category) => category.id === editingCategoryId);
      const conflictingCategory = categories.find((category) => category.id !== editingCategoryId && (
        category.id === id || normalizeCategoryName(category.name) === normalizeCategoryName(name)
      ));
      if (conflictingCategory) throw new Error(`A category named “${conflictingCategory.name}” already exists.`);

      if (editingCategory) {
        const productSnapshot = await getDocs(collection(db, 'products'));
        const attachedProducts = productSnapshot.docs.filter((product) => {
          const data = product.data();
          return data.categoryId === editingCategory.id || normalizeCategoryName(String(data.category || '')) === normalizeCategoryName(editingCategory.name);
        });
        if (attachedProducts.length > 498) throw new Error('This category is attached to more products than can be safely renamed in one save.');
        const batch = writeBatch(db);
        const oldCategoryRef = doc(db, 'categories', editingCategory.id);
        const newCategoryRef = doc(db, 'categories', id);
        for (const product of attachedProducts) batch.update(product.ref, { category: name, categoryId: id });
        batch.set(newCategoryRef, { name, normalizedName: normalizeCategoryName(name), updatedAt: new Date() }, { merge: true });
        if (editingCategory.id !== id) batch.delete(oldCategoryRef);
        await batch.commit();
        setCategories((current) => current.map((category) => category.id === editingCategory.id ? { id, name } : category).sort((left, right) => left.name.localeCompare(right.name)));
        setEditingCategoryId(null);
        setCategoryDraft('');
        await fetchProducts();
        toast.success(`Category updated. ${attachedProducts.length} ${attachedProducts.length === 1 ? 'product was' : 'products were'} moved to “${name}”.`);
        return;
      }

      const categoryRef = doc(db, 'categories', id);
      await runTransaction(db, async (transaction) => {
        const existing = await transaction.get(categoryRef);
        if (existing.exists()) throw new Error('A category with this spelling already exists.');
        transaction.set(categoryRef, { name, normalizedName: normalizeCategoryName(name), createdAt: new Date(), createdBy: user?.uid || '' });
      });
      setCategories((current) => [...current, { id, name }].sort((left, right) => left.name.localeCompare(right.name)));
      setCategoryDraft('');
      toast.success(`Category “${name}” created.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create this category.');
    } finally {
      setSavingCategory(false);
    }
  };

  const deleteCategory = async (category: { id: string; name: string }) => {
    setSavingCategory(true);
    try {
      const productSnapshot = await getDocs(collection(db, 'products'));
      const attachedCount = productSnapshot.docs.filter((product) => {
        const data = product.data();
        return data.categoryId === category.id || normalizeCategoryName(String(data.category || '')) === normalizeCategoryName(category.name);
      }).length;
      if (attachedCount > 0) {
        toast.error(`“${category.name}” is used by ${attachedCount} ${attachedCount === 1 ? 'product' : 'products'} and cannot be deleted. Rename it if you need to correct its spelling.`);
        return;
      }
      await deleteDoc(doc(db, 'categories', category.id));
      setCategories((current) => current.filter((entry) => entry.id !== category.id));
      toast.success(`Category “${category.name}” deleted.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete this category.');
    } finally {
      setSavingCategory(false);
    }
  };

  const editCategory = (category: { id: string; name: string }) => {
    setEditingCategoryId(category.id);
    setCategoryDraft(category.name);
  };

  const cancelCategoryEdit = () => {
    setEditingCategoryId(null);
    setCategoryDraft('');
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      setImageFiles(Array.from(e.target.files));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const selectedCategory = categories.find((category) => normalizeCategoryName(category.name) === normalizeCategoryName(formData.category));
    if (!selectedCategory) {
      toast.error('Choose a category from the managed category list.');
      return;
    }

    if (formData.variationAttributes.length === 0 || formData.variants.length === 0) {
      toast.error('Add at least one variation and one stocked variation line.');
      return;
    }
    const normalizedAttributes = formData.variationAttributes.map((attribute) => attribute.trim());
    const signatures = new Set<string>();
    for (const variant of formData.variants) {
      const values = normalizedAttributes.map((attribute) => variant.attributes[attribute]?.trim() || '');
      if (values.some((value) => !value)) {
        toast.error('Complete every configured variation for each variation line.');
        return;
      }
      const signature = JSON.stringify(values.map((value) => value.toLocaleLowerCase()));
      if (signatures.has(signature)) {
        toast.error('Each variation combination must be unique.');
        return;
      }
      signatures.add(signature);
    }
    const hasInitialStock = formData.variants.some((variant) => Number(variant.stock) > 0);
    if (!editingProduct && hasInitialStock && !formData.stockLocationId) {
      toast.error('Choose a stock location before saving a product with stock.');
      return;
    }

    let finalImages = [...formData.images];

    try {
      if (imageFiles.length > 0) {
        setUploadingImage(true);
        const uploadResults = await Promise.allSettled(
          imageFiles.map(async (file) => {
            const imageRef = ref(storage, `${storagePathPrefix}/products/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`);
            const snapshot = await uploadBytes(imageRef, file);
            return await getDownloadURL(snapshot.ref);
          })
        );
        const uploadedUrls = uploadResults
          .filter((result): result is PromiseFulfilledResult<string> => result.status === 'fulfilled')
          .map((result) => result.value);
        const failedUploads = uploadResults.length - uploadedUrls.length;
        if (failedUploads > 0) {
          console.error('Storage upload errors:', uploadResults.filter((result) => result.status === 'rejected'));
          if (uploadedUrls.length === 0) {
            toast.error(`Image upload failed for all ${failedUploads} image(s). Check your connection and try again.`);
            return;
          }
          toast.warning(`${failedUploads} image(s) failed to upload and were skipped. The product will save with the remaining images.`);
        }
        finalImages = [...finalImages, ...uploadedUrls];
      }

      setUploadingImage(true);
      const variantUploadResults = await Promise.allSettled(formData.variants.map(async (variant) => {
        const imageFile = variantImageFiles[variant.id];
        let imageUrl = variant.imageUrl || '';
        if (imageFile) {
          const imageRef = ref(storage, `${storagePathPrefix}/products/variants/${Date.now()}_${crypto.randomUUID()}_${imageFile.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`);
          const snapshot = await uploadBytes(imageRef, imageFile);
          imageUrl = await getDownloadURL(snapshot.ref);
        }
        return { ...variant, imageUrl };
      }));
      const variantsWithImages = variantUploadResults.flatMap((result, index) => {
        if (result.status === 'fulfilled') return [result.value];
        console.error(`Variation photo upload failed for line ${index + 1}:`, result.reason);
        toast.warning(`A variation photo failed to upload. Line ${index + 1} will save without its new photo.`);
        return [{ ...formData.variants[index], imageUrl: formData.variants[index].imageUrl || '' }];
      });

      // The product image is optional. When none is provided, fall back to the
      // first variation photo so the product still has a cover image wherever
      // one is expected (storefront, cart, admin lists).
      let finalImageUrl = finalImages.length > 0
        ? finalImages[0]
        : (variantsWithImages.find((variant) => variant.imageUrl)?.imageUrl || '');
      if (finalImageUrl && finalImages.length === 0) {
        finalImages = [finalImageUrl];
      }

      const costPriceDraft = formData.costPrice.trim();
      const parsedCostPrice = costPriceDraft === '' ? null : Number(costPriceDraft);
      if (parsedCostPrice !== null && (!Number.isFinite(parsedCostPrice) || parsedCostPrice < 0)) {
        toast.error('Cost price must be a number that is zero or greater.');
        return;
      }

      const productData = {
        name: formData.name,
        description: formData.description.trim() || formData.name.trim(),
        price: parseFloat(formData.price),
        imageUrl: finalImageUrl,
        images: finalImages,
        category: selectedCategory.name,
        categoryId: selectedCategory.id,
        status: formData.status,
        stock: editingProduct ? (editingProduct.stock || 0) : variantsWithImages.reduce((sum, variant) => sum + quantityOf(variant.stock), 0),
        isAvailable: editingProduct?.isAvailable ?? true,
        createdAt: editingProduct ? (editingProduct.createdAt || Date.now()) : Date.now(),
        variationAttributes: normalizedAttributes,
        variations: [],
        ...(parsedCostPrice === null ? {} : { costPrice: parsedCostPrice }),
        variants: variantsWithImages.map((variant) => ({
          id: variant.id || crypto.randomUUID(),
          attributes: Object.fromEntries(normalizedAttributes.map((attribute) => [attribute, variant.attributes[attribute].trim()])),
          label: getVariantLabel({ ...variant, attributes: variant.attributes }, normalizedAttributes),
          stock: variant.stock,
          imageUrl: variant.imageUrl || '',
          ...(variant.costPrice === undefined || variant.costPrice === null ? {} : { costPrice: variant.costPrice }),
        }))
      };

      if (editingProduct) {
        const productRef = doc(db, 'products', editingProduct.id);
        const protectedImageUrls = new Set<string>();
        await runTransaction(db, async (transaction) => {
          const snapshot = await transaction.get(productRef);
          if (!snapshot.exists()) throw new Error('This product no longer exists. Refresh inventory and try again.');
          const rawVariants = Array.isArray(snapshot.data().variants) ? snapshot.data().variants : [];
          for (const rawVariant of rawVariants) {
            const variantImageUrl = rawVariant?.imageUrl;
            if (typeof variantImageUrl === 'string' && variantImageUrl) protectedImageUrls.add(variantImageUrl);
          }
          const currentVariants = normalizeProduct(editingProduct.id, snapshot.data() as any).variants || [];
          const submittedIds = new Set(productData.variants.map((variant) => variant.id));
          for (const current of currentVariants) {
            if (Number(current.stock) > 0 && !submittedIds.has(current.id)) {
              throw new Error('A SKU with stock on hand cannot be removed. Sell or return its stock first.');
            }
            const submitted = productData.variants.find((variant) => variant.id === current.id);
            const currentSignature = JSON.stringify(Object.fromEntries(Object.entries(current.attributes || {}).sort(([left], [right]) => left.localeCompare(right))));
            const submittedSignature = submitted ? JSON.stringify(Object.fromEntries(Object.entries(submitted.attributes || {}).sort(([left], [right]) => left.localeCompare(right)))) : '';
            if (Number(current.stock) > 0 && submitted && currentSignature !== submittedSignature) {
              throw new Error('A SKU with stock on hand cannot have its attributes changed. Add a new variation instead.');
            }
          }
          const legacyAggregateStock = currentVariants.length === 0 ? Math.max(0, Number(snapshot.data().stock) || 0) : 0;
          if (legacyAggregateStock > 0) {
            const allocatedStock = productData.variants.reduce((sum, variant) => sum + Math.max(0, Number(variant.stock) || 0), 0);
            if (allocatedStock !== legacyAggregateStock) {
              throw new Error(`Allocate the existing ${legacyAggregateStock} units across variation lines before saving. The allocated total must match exactly.`);
            }
          }
          const inventoryRef = formData.stockLocationId
            ? doc(db, 'locations', formData.stockLocationId, 'inventory', editingProduct.id)
            : null;
          const inventorySnapshot = inventoryRef ? await transaction.get(inventoryRef) : null;
          const inventoryData = inventorySnapshot?.exists() ? inventorySnapshot.data() : null;
          const locationVariants = stockMapOf(inventoryData?.variants);
          let hasStockChange = false;
          const variants = productData.variants.map((variant) => {
            const currentStock = currentVariants.find((current) => current.id === variant.id)?.stock;
            const nextStock = quantityOf(variant.stock);
            const delta = nextStock - quantityOf(currentStock ?? nextStock);
            if (delta !== 0) {
              hasStockChange = true;
              const nextLocationStock = quantityOf(locationVariants[variant.id]) + delta;
              if (nextLocationStock < 0) {
                throw new Error(`${productData.name}: the stock adjustment would reduce ${locationNameById(formData.stockLocationId)} below zero. Use a stock transfer instead.`);
              }
              locationVariants[variant.id] = nextLocationStock;
            }
            return { ...variant, stock: nextStock };
          });
          if (hasStockChange && !formData.stockLocationId) {
            throw new Error('Choose a stock location before changing stock quantities.');
          }
          if (inventoryRef && hasStockChange) {
            transaction.set(inventoryRef, {
              ...(inventoryData || {}),
              locationId: formData.stockLocationId,
              productId: editingProduct.id,
              variants: locationVariants,
              legacyStock: quantityOf(inventoryData?.legacyStock),
              updatedAt: new Date(),
            }, { merge: true });
          }
          const stock = variants.reduce((sum, variant) => sum + quantityOf(variant.stock), 0);
          transaction.update(productRef, {
            ...productData,
            costPrice: parsedCostPrice === null ? deleteField() : parsedCostPrice,
            variants,
            variationAttributes: normalizedAttributes,
            variations: [],
            stock,
            isAvailable: variants.length ? stock > 0 : (snapshot.data().isAvailable ?? stock > 0),
          });
        });

        // Delete images from storage that were removed during edit. Never delete
        // a URL a variation still references (its own SKU photo, or a legacy
        // stamped cover) so variation images cannot be corrupted by gallery cleanup.
        for (const variant of productData.variants) {
          if (variant.imageUrl) protectedImageUrls.add(variant.imageUrl);
        }
        for (const url of imagesToDelete) {
          if (protectedImageUrls.has(url)) continue;
          if (url.includes('firebasestorage.googleapis.com')) {
            try {
              const imageRef = ref(storage, url);
              await deleteObject(imageRef);
            } catch (err) {
              console.error("Failed to delete image from storage:", url, err);
            }
          }
        }

        toast.success("Product updated successfully");
      } else {
        const productRef = await addDoc(collection(db, 'products'), productData);
        const stockByVariant = productData.variants
          .map((variant: ProductVariant) => ({ variantId: variant.id, stock: quantityOf(variant.stock) }))
          .filter((entry: { stock: number }) => entry.stock > 0);
        if (formData.stockLocationId && stockByVariant.length) {
          await setDoc(doc(db, 'locations', formData.stockLocationId, 'inventory', productRef.id), {
            locationId: formData.stockLocationId,
            productId: productRef.id,
            variants: Object.fromEntries(stockByVariant.map((entry: { variantId: string; stock: number }) => [entry.variantId, entry.stock])),
            legacyStock: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
          }, { merge: true });
        }
        toast.success("Product added successfully");
      }
      setIsDialogOpen(false);
      fetchProducts();
      resetForm();
    } catch (error: any) {
      console.error("Error saving product to Firestore:", error);
      toast.error(`Failed to save product: ${error?.message || String(error)}`);
    } finally {
      // CRITICAL: Ensure we always clear the loading state no matter where it fails
      setUploadingImage(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const productToDelete = products.find(p => p.id === id);
      const onHand = productToDelete?.variants?.length
        ? productToDelete.variants.reduce((sum, variant) => sum + Math.max(0, Number(variant.stock) || 0), 0)
        : Math.max(0, Number(productToDelete?.stock) || 0);
      if (onHand > 0) {
        toast.error('This product still has stock. Sell it or receive/adjust its stock before deleting the product.');
        return;
      }
      if (productToDelete && !window.confirm(`Delete “${productToDelete.name}” from inventory? This permanently removes the product and its photos and cannot be undone.`)) return;
      await deleteDoc(doc(db, 'products', id));

      if (productToDelete) {
        const urlsToDelete = productToDelete.images && productToDelete.images.length > 0
          ? productToDelete.images
          : (productToDelete.imageUrl ? [productToDelete.imageUrl] : []);

        for (const url of urlsToDelete) {
          if (url.includes('firebasestorage.googleapis.com')) {
            try {
              const imageRef = ref(storage, url);
              await deleteObject(imageRef);
            } catch (err) {
              console.error("Failed to delete image from storage during product deletion", url, err);
            }
          }
        }
      }

      toast.success("Product deleted");
      fetchProducts();
    } catch (error) {
      console.error("Error deleting product:", error);
      toast.error("Failed to delete product");
    }
  };

  const toggleProductStatus = async (product: Product) => {
    const nextStatus = product.status === 'inactive' ? 'active' : 'inactive';
    try {
      await updateDoc(doc(db, 'products', product.id), { status: nextStatus });
      setProducts((current) => current.map((entry) => entry.id === product.id ? { ...entry, status: nextStatus } : entry));
      toast.success(`${product.name} is now ${nextStatus}.`);
    } catch (error) {
      console.error('Could not update product status:', error);
      toast.error('Could not update this product status.');
    }
  };

  const openEditDialog = (product: Product) => {
    setEditingProduct(product);
    setNewVariationName('');
    setFormData({
      name: product.name,
      description: product.description,
      price: product.price.toString(),
      costPrice: product.costPrice === undefined || product.costPrice === null ? '' : String(product.costPrice),
      imageUrl: product.imageUrl,
      images: product.images && product.images.length > 0 ? product.images : (product.imageUrl ? [product.imageUrl] : []),
      category: product.category,
      status: product.status || 'active',
      isAvailable: product.isAvailable ?? product.stock > 0,
      stockLocationId: defaultLocationId,
      variationAttributes: product.variationAttributes || [],
      variations: product.variations || [],
      variants: product.variants || []
    });
    setImagesToDelete([]);
    setVariantImageFiles({});
    setIsDialogOpen(true);
  };

  const resetForm = () => {
    setEditingProduct(null);
    setNewVariationName('');
    setFormData({
      name: '',
      description: '',
      price: '',
      costPrice: '',
      imageUrl: '',
      images: [],
      category: '',
      status: 'active',
      isAvailable: true,
      stockLocationId: defaultLocationId,
      variationAttributes: [],
      variations: [],
      variants: []
    });
    setImageFiles([]);
    setImagesToDelete([]);
    setVariantImageFiles({});
  };

  const saveLocation = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = locationDraft.name.trim();
    if (!name) {
      toast.error('Enter a location name.');
      return;
    }
    try {
      const data = {
        name,
        code: locationDraft.code.trim(),
        status: locationDraft.status,
        sortOrder: editingLocationId ? undefined : locations.length,
        updatedAt: new Date(),
        updatedBy: user?.uid || null,
      };
      if (editingLocationId) await updateDoc(doc(db, 'locations', editingLocationId), data);
      else await setDoc(doc(db, 'locations', name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || crypto.randomUUID()), { ...data, createdAt: new Date(), createdBy: user?.uid || null, isDefault: locations.length === 0 }, { merge: true });
      setLocationDraft({ name: '', code: '', status: 'active' });
      setEditingLocationId(null);
      toast.success(editingLocationId ? 'Location updated.' : 'Location added.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save this location.');
    }
  };

  const chooseDefaultLocation = async (location: StoreLocation) => {
    try {
      const batch = writeBatch(db);
      for (const entry of locations) batch.update(doc(db, 'locations', entry.id), { isDefault: entry.id === location.id });
      await batch.commit();
      toast.success(`${location.name} is now the default location.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update the default location.');
    }
  };

  const submitStockTransfer = async (event: React.FormEvent) => {
    event.preventDefault();
    const quantity = quantityOf(transferDraft.quantity);
    if (!transferDraft.productId || !transferDraft.variantId || !transferDraft.fromLocationId || !transferDraft.toLocationId || quantity < 1) {
      toast.error('Choose a product, variation, both locations, and a positive quantity.');
      return;
    }
    if (transferDraft.fromLocationId === transferDraft.toLocationId) {
      toast.error('Choose two different locations.');
      return;
    }
    setTransferBusy(true);
    try {
      await transferStock(transferDraft.productId, transferDraft.variantId, quantity, transferDraft.fromLocationId, transferDraft.toLocationId, transferDraft.note);
      setTransferDraft((current) => ({ ...current, quantity: '1', note: '' }));
      await fetchProducts();
      toast.success('Stock transfer recorded.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not transfer stock.');
    } finally {
      setTransferBusy(false);
    }
  };

  const runLocationMigration = async () => {
    if (!window.confirm('Move existing stock into Main Store and backfill older sales and orders? This only adds missing records and can be run again safely.')) return;
    setTransferBusy(true);
    try {
      const result = await migrateToLocations();
      await fetchProducts();
      toast.success(`Main Store ready. ${result.migratedProducts} products, ${result.backfilledSales} sales, and ${result.backfilledOrders} orders updated.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not migrate stock to locations.');
    } finally {
      setTransferBusy(false);
    }
  };

  if (!user || !canAccessAdmin) {
    return <Navigate to="/" />;
  }

  const navigationGroups: { label: string; items: { id: AdminSection; label: string; icon: React.ComponentType<{ className?: string }> }[] }[] = isAdmin ? [
    {
      label: 'Workspace', items: [
        { id: 'overview' as AdminSection, label: 'Dashboard', icon: LayoutDashboard },
        { id: 'orders' as AdminSection, label: 'Orders', icon: ClipboardList },
        { id: 'pos' as AdminSection, label: 'Sales / POS', icon: ShoppingCart },
        { id: 'sales' as AdminSection, label: 'Sales History', icon: BarChart3 },
        { id: 'reports' as AdminSection, label: 'Sales by Items', icon: TrendingUp },
      ]
    },
    {
      label: 'Stock control', items: [
        { id: 'locations' as AdminSection, label: 'Locations & Transfers', icon: Store },
        { id: 'inventory' as AdminSection, label: 'Items & Inventory', icon: Box },
        { id: 'categories' as AdminSection, label: 'Product Categories', icon: Tag },
        { id: 'purchases' as AdminSection, label: 'Purchases', icon: Truck },
        { id: 'vendors' as AdminSection, label: 'Vendors', icon: Store },
      ]
    },
    {
      label: 'Business', items: [
        { id: 'payments' as AdminSection, label: 'Payment Accounts', icon: Landmark },
        { id: 'staff' as AdminSection, label: 'Staff Access', icon: Users },
      ]
    },
  ] : [{
    label: canSell ? 'Store operations' : 'Fulfillment',
    items: [
      ...(canSell ? [{ id: 'pos' as AdminSection, label: 'Sales / POS', icon: ShoppingCart }] : []),
      { id: 'orders' as AdminSection, label: 'Orders', icon: ClipboardList },
    ],
  }];
  const activeSectionLabel = navigationGroups.flatMap((group) => group.items).find((item) => item.id === activeTab)?.label || 'Admin';
  const unavailableSections: string[] = [];

  return (
    <div className="flex min-h-screen flex-1 bg-[#f4f5f4]">
      {sidebarOpen && <button type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} className="fixed inset-0 z-40 bg-black/40 md:hidden" />}

      <aside id="admin-sidebar" className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-gray-200 bg-white transition-transform duration-200 md:sticky md:top-0 md:z-auto md:h-screen md:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex h-20 items-center gap-3 border-b border-gray-100 px-5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-gray-100 bg-white p-1">
            <img src="https://i.postimg.cc/P5qfGq1R/Lamlad-Logo.png" alt="Lamlad Store logo" className="h-full w-full object-contain" />
          </div>
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold text-gray-900">Lamlad Store</p><p className="truncate text-xs text-gray-500">{isAdmin ? 'Manager workspace' : 'Store operations'}</p></div>
          <button type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} className="-mr-2 p-2 text-gray-500 hover:text-gray-900 md:hidden"><X className="h-5 w-5" /></button>
        </div>
        <nav aria-label="Admin sections" className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
          {navigationGroups.map((group) => {
            const isCollapsed = openGroup !== group.label;
            return <div key={group.label}>
            <button type="button" onClick={() => setOpenGroup((current) => (current === group.label ? null : group.label))} aria-expanded={!isCollapsed} className="flex w-full items-center justify-between rounded-md px-3 pb-2 text-[11px] font-semibold uppercase text-gray-400 transition-colors hover:text-gray-600"><span>{group.label}</span><ChevronDown className={`h-3.5 w-3.5 transition-transform ${isCollapsed ? '-rotate-90' : ''}`} /></button>
            {!isCollapsed && <div className="space-y-1">{group.items.map((item) => {
              const Icon = item.icon;
              const isUnavailable = unavailableSections.includes(item.id);
              return <button key={item.id} type="button" onClick={() => { setActiveTab(item.id); setSidebarOpen(false); }} aria-current={activeTab === item.id ? 'page' : undefined} aria-disabled={isUnavailable || undefined} className={`flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-left text-sm transition-colors ${activeTab === item.id ? 'bg-gray-900 font-semibold text-white' : isUnavailable ? 'text-gray-400 hover:bg-gray-50 hover:text-gray-600' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'}`}><Icon className="h-4 w-4 shrink-0" /><span className="flex-1">{item.label}</span>{isUnavailable && <span className="text-[10px]">Soon</span>}</button>;
            })}</div>}
          </div>;
          })}
        </nav>
        <div className="border-t border-gray-100 p-4"><p className="truncate text-xs font-medium text-gray-700">{user.email}</p><p className="mt-1 text-[11px] text-gray-400">Signed in · {isAdmin ? 'Manager' : 'Attendant'}</p></div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" aria-label="Open navigation" aria-expanded={sidebarOpen} aria-controls="admin-sidebar" onClick={() => setSidebarOpen((open) => !open)} className="-ml-2 shrink-0 p-2 text-gray-700 transition-colors hover:bg-gray-100 hover:text-gray-900 md:hidden"><Menu className="h-5 w-5" /></button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold leading-tight text-gray-900">{activeSectionLabel}</h1>
              <p className="hidden text-xs text-gray-500 sm:block">{isAdmin ? 'Manager console' : 'Order fulfillment console'}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3 text-sm font-medium">
            <Link to="/" className="inline-flex items-center gap-2 rounded-md border border-gray-200 px-3 py-2 text-gray-700 hover:bg-gray-50" aria-label="Back to storefront">
              <Store className="h-4 w-4" /><span className="hidden sm:inline">View storefront</span>
            </Link>
            <span className="hidden truncate text-gray-600 sm:inline-block">{user.email}</span>
            <AdminNotifications userId={user.uid} onViewOrders={() => setActiveTab('orders')} />
            <div className="flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-gray-100 font-bold text-gray-900">
              {user.email?.charAt(0).toUpperCase() || 'U'}
            </div>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
          {unavailableSections.includes(activeTab) && <section className="rounded-lg border border-dashed border-gray-300 bg-white px-6 py-16 text-center"><h2 className="text-lg font-semibold text-gray-900">{activeSectionLabel}</h2><p className="mt-2 text-sm text-gray-500">This section is not available yet.</p></section>}

          {isAdmin && activeTab === 'overview' && <section className="overflow-hidden rounded-3xl bg-[#17221d] p-6 text-white shadow-sm sm:p-8">
            <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
              <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-200">Store workspace</p><h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">{`${new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 17 ? 'Good afternoon' : 'Good evening'}, ${user.displayName?.trim() || user.email?.split('@')[0] || 'there'}.`}</h1><p className="mt-2 max-w-xl text-sm leading-relaxed text-white/70">Review today’s sales, respond to orders, and keep product availability up to date.</p></div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => setActiveTab('orders')} className="bg-white text-gray-900 hover:bg-gray-100"><ClipboardList className="mr-2 h-4 w-4" />Review orders</Button>
                <Button type="button" variant="outline" onClick={() => setActiveTab('inventory')} className="border-white/30 bg-white/5 text-white hover:bg-white/10"><Plus className="mr-2 h-4 w-4" />Manage products</Button>
                <Button type="button" variant="outline" onClick={() => setActiveTab('pos')} className="border-white/30 bg-white/5 text-white hover:bg-white/10"><ShoppingCart className="mr-2 h-4 w-4" />Record a sale</Button>
              </div>
            </div>
            <div className="mt-7 grid gap-3 sm:grid-cols-2">
              <button type="button" onClick={() => setActiveTab('orders')} className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 p-4 text-left transition-colors hover:bg-white/10"><span><span className="block text-sm font-semibold">Orders needing attention</span><span className="mt-1 block text-xs text-white/60">Check payment reports and approve ready orders</span></span><span className="ml-4 rounded-full bg-amber-300 px-3 py-1 text-sm font-bold text-gray-900">Open</span></button>
              <button type="button" onClick={() => setActiveTab('inventory')} className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 p-4 text-left transition-colors hover:bg-white/10"><span><span className="block text-sm font-semibold">Low stock variations</span><span className="mt-1 block text-xs text-white/60">Review SKUs with 1–3 units remaining</span></span><span className="ml-4 rounded-full bg-white/15 px-3 py-1 text-sm font-bold">{lowStockCount}</span></button>
            </div>
          </section>}

          <AdminOperations products={products} locations={locations} operatorId={user.uid} operatorName={user.displayName || user.email || 'Staff'} isManager={isAdmin} canSell={isAdmin || canSell} canApproveOrders={isAdmin || canApproveOrders} canSplitOrders={isAdmin || canSplitOrders} activeTab={activeTab} onInventoryChanged={fetchProducts} onPurchaseCostsChange={setPurchaseCosts} />

          {/* Inventory and catalog summary follows the sales panel on the dashboard. */}
          {isAdmin && activeTab === 'overview' && <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] transition-transform hover:-translate-y-1 duration-300">
              <div className="flex justify-between items-start mb-4">
                <div className="text-sm font-semibold text-gray-500 uppercase tracking-wider">Units In Stock</div>
                <div className="p-2 bg-green-50 rounded-lg text-green-600"><Tag className="h-4 w-4" /></div>
              </div>
              <div className="text-3xl font-extrabold text-gray-900">{totalStock.toLocaleString()}</div>
              <div className="mt-2 text-sm font-medium text-gray-400">Across all product variants</div>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] transition-transform hover:-translate-y-1 duration-300">
              <div className="flex justify-between items-start mb-4">
                <div className="text-sm font-semibold text-gray-500 uppercase tracking-wider">Total Products</div>
                <div className="p-2 bg-blue-50 rounded-lg text-blue-600"><Box className="h-4 w-4" /></div>
              </div>
              <div className="text-3xl font-extrabold text-gray-900">{products.length}</div>
              <div className="mt-2 text-sm font-medium text-gray-400">{skuCount} variation lines</div>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] transition-transform hover:-translate-y-1 duration-300">
              <div className="flex justify-between items-start mb-4">
                <div className="text-sm font-semibold text-gray-500 uppercase tracking-wider">Avg. Price</div>
                <div className="p-2 bg-purple-50 rounded-lg text-purple-600"><RefreshCw className="h-4 w-4" /></div>
              </div>
              <div className="break-words text-2xl font-extrabold tabular-nums text-gray-900 sm:text-3xl">
                ₦{products.length > 0 ? (products.reduce((sum, p) => sum + p.price, 0) / products.length).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00'}
              </div>
              <div className="mt-2 text-sm font-medium text-gray-400">Per item average</div>
            </div>

            <div
              role="button"
              tabIndex={0}
              title="Double-click to view all out-of-stock items"
              onDoubleClick={() => setIsOutOfStockDialogOpen(true)}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setIsOutOfStockDialogOpen(true); } }}
              className="cursor-pointer bg-white p-6 rounded-2xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] transition-transform hover:-translate-y-1 duration-300 focus:outline-none focus:ring-2 focus:ring-orange-300"
            >
              <div className="flex justify-between items-start mb-4">
                <div className="text-sm font-semibold text-gray-500 uppercase tracking-wider text-orange-500">Out of Stock</div>
                <div className="p-2 bg-orange-50 rounded-lg text-orange-600"><Box className="h-4 w-4" /></div>
              </div>
              <div className="text-3xl font-extrabold text-gray-900">
                {outOfStockCount}
              </div>
              <div className="mt-2 text-sm font-medium text-orange-500">Items unavailable</div>
              <div className="mt-1 text-xs text-gray-400">Double-click to view items</div>
            </div>

            <div className="bg-amber-50 p-6 rounded-2xl border border-amber-100">
              <div className="text-sm font-semibold text-amber-800 uppercase">Legacy units</div>
              <div className="mt-4 text-3xl font-extrabold text-amber-950">{legacyStock.toLocaleString()}</div>
              <div className="mt-2 text-sm text-amber-800">Need variation allocation</div>
            </div>
          </div>}

          {/* Product Categories Section */}
          {isAdmin && activeTab === 'locations' && <div className="space-y-6">
            <section className="rounded-3xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div><h2 className="text-lg font-bold text-gray-900">Store locations</h2><p className="mt-1 text-sm text-gray-500">Each location keeps its own stock quantities. Prices and costs stay the same across the business.</p></div>
                <Button type="button" variant="outline" disabled={transferBusy} onClick={() => void runLocationMigration()}><RefreshCw className="mr-2 h-4 w-4" />Move existing stock to Main Store</Button>
              </div>
              <form onSubmit={saveLocation} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px_160px_auto] sm:items-end">
                <div className="space-y-1"><Label htmlFor="locationName">Location name</Label><Input id="locationName" value={locationDraft.name} onChange={(event) => setLocationDraft((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Main Store" required /></div>
                <div className="space-y-1"><Label htmlFor="locationCode">Code</Label><Input id="locationCode" value={locationDraft.code} onChange={(event) => setLocationDraft((current) => ({ ...current, code: event.target.value }))} placeholder="Optional" /></div>
                <div className="space-y-1"><Label htmlFor="locationStatus">Status</Label><select id="locationStatus" value={locationDraft.status} onChange={(event) => setLocationDraft((current) => ({ ...current, status: event.target.value as 'active' | 'inactive' }))} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
                <div className="flex gap-2"><Button type="submit" className="bg-black text-white hover:bg-gray-800">{editingLocationId ? 'Save' : 'Add location'}</Button>{editingLocationId && <Button type="button" variant="outline" onClick={() => { setEditingLocationId(null); setLocationDraft({ name: '', code: '', status: 'active' }); }}>Cancel</Button>}</div>
              </form>
              <div className="mt-5 divide-y divide-gray-100 border-t border-gray-100">
                {locations.length === 0 ? <p className="py-6 text-sm text-gray-500">No locations yet. Add one, then run the stock migration.</p> : locations.map((location) => (
                  <div key={location.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0"><p className="font-semibold text-gray-900">{location.name}{location.isDefault && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-800">Default</span>}{location.status === 'inactive' && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">Inactive</span>}</p><p className="mt-1 text-xs text-gray-500">{location.code || location.id}</p></div>
                    <div className="flex gap-2"><Button type="button" size="sm" variant="outline" disabled={location.isDefault} onClick={() => void chooseDefaultLocation(location)}>Make default</Button><Button type="button" size="sm" variant="outline" onClick={() => { setEditingLocationId(location.id); setLocationDraft({ name: location.name, code: location.code || '', status: location.status }); }}><Pencil className="mr-2 h-4 w-4" />Edit</Button></div>
                  </div>
                ))}
              </div>
            </section>
            <section className="rounded-3xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
              <div className="mb-5"><h2 className="text-lg font-bold text-gray-900">Stock transfer</h2><p className="mt-1 text-sm text-gray-500">Move units from one location to another. Aggregate stock stays unchanged.</p></div>
              <form onSubmit={submitStockTransfer} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1"><Label htmlFor="transferProduct">Product</Label><select id="transferProduct" value={transferDraft.productId} onChange={(event) => setTransferDraft((current) => ({ ...current, productId: event.target.value, variantId: '' }))} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm" required><option value="">Select product</option>{products.filter((product) => product.status !== 'inactive').map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></div>
                <div className="space-y-1"><Label htmlFor="transferVariant">Variation</Label><select id="transferVariant" value={transferDraft.variantId} onChange={(event) => setTransferDraft((current) => ({ ...current, variantId: event.target.value }))} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm" required><option value="">Select variation</option>{(products.find((product) => product.id === transferDraft.productId)?.variants || []).map((variant) => <option key={variant.id} value={variant.id}>{variant.label || getVariantLabel(variant, products.find((product) => product.id === transferDraft.productId)?.variationAttributes)}</option>)}</select></div>
                <div className="space-y-1"><Label htmlFor="transferQuantity">Quantity</Label><Input id="transferQuantity" type="number" min="1" step="1" value={transferDraft.quantity} onChange={(event) => setTransferDraft((current) => ({ ...current, quantity: event.target.value }))} required /></div>
                <div className="space-y-1"><Label htmlFor="transferFrom">From</Label><select id="transferFrom" value={transferDraft.fromLocationId} onChange={(event) => setTransferDraft((current) => ({ ...current, fromLocationId: event.target.value }))} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm" required><option value="">Select location</option>{activeLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></div>
                <div className="space-y-1"><Label htmlFor="transferTo">To</Label><select id="transferTo" value={transferDraft.toLocationId} onChange={(event) => setTransferDraft((current) => ({ ...current, toLocationId: event.target.value }))} className="h-10 w-full rounded-md border border-input bg-white px-3 text-sm" required><option value="">Select location</option>{activeLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></div>
                <div className="space-y-1"><Label htmlFor="transferNote">Note</Label><Input id="transferNote" value={transferDraft.note} onChange={(event) => setTransferDraft((current) => ({ ...current, note: event.target.value }))} placeholder="Optional reason" /></div>
                <div className="sm:col-span-2 lg:col-span-3"><Button type="submit" disabled={transferBusy || activeLocations.length < 2} className="bg-black text-white hover:bg-gray-800">{transferBusy ? 'Transferring...' : 'Transfer stock'}</Button></div>
              </form>
            </section>
            <section className="rounded-3xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
              <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                <div><h2 className="text-lg font-bold text-gray-900">Location stock</h2><p className="mt-1 text-sm text-gray-500">Per-location quantities are admin-only. Storefront availability continues to use combined stock.</p></div>
                <div className="space-y-1"><Label htmlFor="stockViewLocation">View location</Label><select id="stockViewLocation" value={stockViewLocationId} onChange={(event) => setLocationStockLocationId(event.target.value)} className="h-10 min-w-[180px] rounded-md border border-input bg-white px-3 text-sm"><option value="">Select location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></div>
              </div>
              {locationStock.length === 0 ? <p className="py-6 text-sm text-gray-500">No stock recorded for this location. Run the migration or add stock through purchases/product edits.</p> : (
                <div className="overflow-x-auto"><Table>
                  <TableHeader><TableRow><TableHead>Product</TableHead><TableHead>Variation</TableHead><TableHead className="text-right">Units</TableHead></TableRow></TableHeader>
                  <TableBody>{locationStock.map((row) => <TableRow key={`${row.productId}:${row.variantId || 'standard'}`}><TableCell className="font-medium text-gray-900">{row.productName}</TableCell><TableCell>{row.label}</TableCell><TableCell className="text-right">{row.stock}</TableCell></TableRow>)}</TableBody>
                </Table></div>
              )}
            </section>
            <section className="rounded-3xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
              <div className="mb-5"><h2 className="text-lg font-bold text-gray-900">Recent stock transfers</h2><p className="mt-1 text-sm text-gray-500">Last 10 location-to-location movements.</p></div>
              {transfers.length === 0 ? <p className="py-4 text-sm text-gray-500">No transfers recorded yet.</p> : (
                <div className="divide-y divide-gray-100">{transfers.map((transfer) => (
                  <div key={transfer.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div><p className="font-medium text-gray-900">{transfer.productName || 'Product'} · {transfer.variantLabel || 'Variation'}</p><p className="mt-1 text-xs text-gray-500">{transfer.fromLocationName || 'Unknown'} → {transfer.toLocationName || 'Unknown'}{transfer.note ? ` · ${transfer.note}` : ''}</p></div>
                    <div className="text-right"><p className="font-semibold text-gray-900">{transfer.quantity ?? 0} units</p><p className="mt-1 text-xs text-gray-500">{transfer.createdByName || ''} {formatTransferTimestamp(transfer.createdAt)}</p></div>
                  </div>
                ))}</div>
              )}
            </section>
          </div>}

          {isAdmin && activeTab === 'categories' && <section className="rounded-3xl border border-gray-100 bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-4"><h2 className="text-xl font-bold text-gray-900">Product Categories</h2><p className="mt-1 text-sm text-gray-500">Create, rename, and remove the categories products are filed under. Renaming a category updates every product assigned to it, and a category can only be deleted while no products use it.</p></div>
            <form onSubmit={saveCategory} className="flex flex-col gap-3 sm:flex-row">
              <Input value={categoryDraft} onChange={(event) => setCategoryDraft(event.target.value)} placeholder={editingCategoryId ? 'Edit category name' : 'New category name'} aria-label={editingCategoryId ? 'Edit category name' : 'New category name'} maxLength={60} required />
              <Button type="submit" disabled={savingCategory || !categoryDraft.trim()} className="shrink-0 bg-black text-white hover:bg-gray-800">{editingCategoryId ? <Pencil className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}{savingCategory ? 'Saving…' : editingCategoryId ? 'Save category' : 'Create category'}</Button>
              {editingCategoryId && <Button type="button" variant="outline" disabled={savingCategory} onClick={cancelCategoryEdit}>Cancel</Button>}
            </form>
            <div className="mt-4 divide-y divide-gray-100">{categories.length ? categories.map((category) => <div key={category.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5"><span className="text-sm font-medium text-gray-800">{category.name}</span><div className="flex gap-2"><Button type="button" variant="outline" size="sm" disabled={savingCategory} onClick={() => editCategory(category)}><Pencil className="mr-2 h-3.5 w-3.5" />Edit</Button><Button type="button" variant="outline" size="sm" disabled={savingCategory} onClick={() => void deleteCategory(category)} className="text-red-700 hover:text-red-800"><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</Button></div></div>) : <span className="py-2 text-sm text-amber-700">Create a category before adding products.</span>}</div>
          </section>}

          {/* Inventory Table Section */}
          {isAdmin && activeTab === 'inventory' && <>
            <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
              <div className="p-6 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-center bg-white gap-4">
                <div className="w-full sm:flex-1">
                  <h2 className="text-xl font-bold text-gray-900">Product Inventory</h2>
                  <p className="text-sm text-gray-500 mt-1">Manage all your products, pricing, and stock.</p>
                  <div className="relative mt-3 max-w-md">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <Input value={inventorySearch} onChange={(event) => setInventorySearch(event.target.value)} placeholder="Search products, categories, SKUs…" aria-label="Search inventory" className="h-10 rounded-full border-gray-200 pl-9 pr-9" />
                    {inventorySearch && <button type="button" aria-label="Clear search" onClick={() => setInventorySearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-gray-400 hover:text-gray-700"><X className="h-4 w-4" /></button>}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setShareSelectedIds(products.filter((product) => product.status !== 'inactive' && (product.variants?.some((variant) => Number(variant.stock) > 0) || (!product.variants?.length && Number(product.stock) > 0))).map((product) => product.id))}>Select in stock</Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => setShareSelectedIds([])} disabled={!shareSelectedIds.length}>Clear selection</Button>
                    {!!shareSelectedIds.length && <Button type="button" size="sm" onClick={openShareQueue} className="bg-emerald-700 text-white hover:bg-emerald-800"><Share2 className="mr-2 h-4 w-4" />Share {shareSelectedIds.length} selected</Button>}
                  </div>
                </div>
                <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:flex-row sm:items-center">
                <Button type="button" variant="outline" onClick={exportInventory} className="h-11 rounded-full px-5"><Download className="mr-2 h-4 w-4" />Download CSV</Button>
                <Dialog open={isDialogOpen} onOpenChange={(open) => {
                  setIsDialogOpen(open);
                  if (!open) resetForm();
                }}>
                  <DialogTrigger render={
                    <Button className="bg-black text-white hover:bg-gray-800 rounded-full h-11 px-6 shadow-md transition-all">
                      <Plus className="mr-2 h-4 w-4" /> Add Product
                    </Button>
                  } />

                  <DialogContent
                    style={{ maxWidth: `min(calc(100vw - 2rem), ${Math.max(550, 430 + formData.variationAttributes.length * 150)}px)` }}
                    className="rounded-3xl p-0 border-none shadow-2xl overflow-hidden"
                  >
                    <DialogHeader className="p-6 pb-2">
                      <DialogTitle className="text-2xl font-bold text-gray-900">{editingProduct ? 'Edit Product' : 'Add New Product'}</DialogTitle>
                    </DialogHeader>
                    <div className="px-6 py-4 bg-gray-50/50 border-t border-gray-100 overflow-y-auto max-h-[70vh]">
                      <form onSubmit={handleSubmit} className="space-y-5">
                        <div className="space-y-2">
                          <Label htmlFor="name" className="text-sm font-semibold text-gray-700">Product Name</Label>
                          <Input id="name" name="name" value={formData.name} onChange={handleInputChange} required className="h-11 rounded-xl bg-white" placeholder="e.g. Minimalist Watch" />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="description" className="text-sm font-semibold text-gray-700">Description <span className="font-normal text-gray-400">(optional)</span></Label>
                          <Input id="description" name="description" value={formData.description} onChange={handleInputChange} className="h-11 rounded-xl bg-white" placeholder="Leave blank to use the product name" />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label htmlFor="price" className="text-sm font-semibold text-gray-700">Selling price (₦)</Label>
                            <Input id="price" name="price" type="number" step="0.01" min="0" value={formData.price} onChange={handleInputChange} required className="h-11 rounded-xl bg-white" placeholder="0.00" />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="costPrice" className="text-sm font-semibold text-gray-700">Cost price (₦) <span className="font-normal text-gray-400">(optional)</span></Label>
                            <Input id="costPrice" name="costPrice" type="number" step="0.01" min="0" value={formData.costPrice} onChange={handleInputChange} className="h-11 rounded-xl bg-white" placeholder="0.00" />
                            <p className="text-xs text-gray-500">Last purchase cost. A new purchase will pre-fill with this amount.</p>
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="stockLocation" className="text-sm font-semibold text-gray-700">Stock changes apply to</Label>
                          <select id="stockLocation" value={formData.stockLocationId} onChange={(event) => setFormData((current) => ({ ...current, stockLocationId: event.target.value }))} className="h-11 w-full rounded-xl border border-input bg-white px-3 text-sm">
                            <option value="">Select location</option>
                            {activeLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                          </select>
                          <p className="text-xs text-gray-500">Initial or edited variation quantities are applied to this location.</p>
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <Label htmlFor="itemStatus" className="text-sm font-semibold text-gray-700">Catalog status</Label>
                            <select id="itemStatus" value={formData.status} onChange={(event) => setFormData((current) => ({ ...current, status: event.target.value as 'active' | 'inactive' }))} className="flex h-11 w-full items-center justify-between rounded-xl border border-input bg-white px-3 py-2 text-sm">
                              <option value="active">Active</option>
                              <option value="inactive">Inactive</option>
                            </select>
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="category" className="text-sm font-semibold text-gray-700">Category</Label>
                            <select id="category" name="category" value={formData.category} onChange={handleInputChange} required className="h-11 w-full rounded-xl border border-input bg-white px-3 text-sm">
                              <option value="">Choose a category</option>
                              {categories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}
                            </select>
                          </div>
                        </div>
                        <div className="space-y-3">
                          <div>
                            <Label htmlFor="newVariation" className="text-sm font-semibold text-gray-700">Variations</Label>
                            <p className="text-xs text-gray-500 mt-1">Choose the variations this item uses, then add only the combinations you actually stock. Prices belong to the item and are shared by every variation.</p>
                          </div>
                          {editingProduct && !editingProduct.variants?.length && Number(editingProduct.stock) > 0 && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">This older item has {editingProduct.stock} units recorded without variation details. Allocate those units across the new lines; the total must equal {editingProduct.stock}. This is a one-time migration, not a stock adjustment.</p>}
                          <div className="flex flex-wrap gap-2">
                            {formData.variationAttributes.map((attribute) => <span key={attribute} className="inline-flex items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm">{attribute}<button type="button" disabled={formData.variants.some((variant) => variant.stock > 0)} aria-label={`Remove ${attribute} variation`} onClick={() => setFormData((prev) => ({ ...prev, variationAttributes: prev.variationAttributes.filter((entry) => entry !== attribute), variants: prev.variants.map((variant) => { const attributes = { ...variant.attributes }; delete attributes[attribute]; return { ...variant, attributes }; }) }))} className="text-gray-400 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40">×</button></span>)}
                          </div>
                          <div className="flex gap-2">
                            <select id="newVariation" value={newVariationName} onChange={(event) => setNewVariationName(event.target.value)} disabled={formData.variants.some((variant) => variant.stock > 0)} className="h-10 max-w-sm rounded-md border border-input bg-white px-3 text-sm disabled:cursor-not-allowed disabled:opacity-50">
                              <option value="">Choose a variation</option>
                              {[...new Set([...VARIATION_OPTIONS, ...formData.variationAttributes])].map((variation) => <option key={variation} value={variation}>{variation}</option>)}
                            </select>
                            <Button type="button" variant="outline" disabled={!newVariationName || formData.variationAttributes.some((entry) => entry.toLowerCase() === newVariationName.toLowerCase()) || formData.variants.some((variant) => variant.stock > 0)} onClick={() => { const attribute = newVariationName; setFormData((prev) => ({ ...prev, variationAttributes: [...prev.variationAttributes, attribute], variants: prev.variants.map((variant) => ({ ...variant, attributes: { ...variant.attributes, [attribute]: '' } })) })); setNewVariationName(''); }}><Plus className="mr-2 h-4 w-4" />Add variation</Button>
                          </div>
                          {formData.variants.map((variant, index) => (
                            <div key={variant.id || index} className="flex flex-wrap items-start gap-3 rounded-xl border border-gray-200 bg-white p-3 sm:flex-nowrap">
                              {formData.variationAttributes.map((attribute) => <div key={attribute} className="min-w-[140px] flex-1 space-y-1"><Label className="text-xs text-gray-500">{attribute}</Label><Input value={variant.attributes?.[attribute] || ''} placeholder={`Enter ${attribute.toLowerCase()}`} disabled={!!editingProduct && Number(variant.stock) > 0} onChange={(event) => setFormData((prev) => ({ ...prev, variants: prev.variants.map((item, itemIndex) => itemIndex === index ? { ...item, attributes: { ...item.attributes, [attribute]: event.target.value } } : item) }))} /></div>)}
                              <div className="min-w-[180px] flex-1 space-y-1">
                                <Label className="text-xs text-gray-500">SKU photo <span className="font-normal text-gray-400">(optional)</span></Label>
                                <Input type="file" accept="image/*" onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  if (file) setVariantImageFiles((current) => ({ ...current, [variant.id]: file }));
                                }} className="h-10 text-xs" />
                                {variant.imageUrl && !variantImageFiles[variant.id] && <img src={variant.imageUrl} alt={`${getVariantLabel(variant, formData.variationAttributes)} SKU`} className="mt-1 h-12 w-12 rounded border object-cover" />}
                                {variantImageFiles[variant.id] && <p className="truncate text-xs text-emerald-700">{variantImageFiles[variant.id].name}</p>}
                              </div>
                              <div className="min-w-[100px] flex-1 space-y-1">
                                <Label className="text-xs text-gray-500">{editingProduct && !editingProduct.variants?.length && Number(editingProduct.stock) > 0 ? 'Allocate legacy units' : 'On hand'}</Label>
                                {editingProduct && !editingProduct.variants?.length && Number(editingProduct.stock) > 0
                                  ? <Input type="number" min="0" step="1" value={variant.stock} onChange={(event) => setFormData((prev) => ({ ...prev, variants: prev.variants.map((item, itemIndex) => itemIndex === index ? { ...item, stock: Number(event.target.value) } : item) }))} />
                                  : <div className="flex h-10 items-center rounded-md border border-gray-200 bg-gray-50 px-3 text-sm font-semibold text-gray-700">{Number(variant.stock) || 0} units</div>}
                              </div>
                              <Button type="button" variant="ghost" size="icon" aria-label="Remove variation" disabled={!!editingProduct && Number(variant.stock) > 0} onClick={() => setFormData((prev) => ({ ...prev, variants: prev.variants.filter((_, itemIndex) => itemIndex !== index) }))} className="mt-5 h-10 w-10 shrink-0 text-red-500 hover:bg-red-50">
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          ))}
                          <Button type="button" variant="outline" size="sm" disabled={formData.variationAttributes.length === 0} onClick={() => setFormData((prev) => ({ ...prev, variants: [...prev.variants, { id: crypto.randomUUID(), attributes: Object.fromEntries(prev.variationAttributes.map((attribute) => [attribute, ''])), stock: 0, imageUrl: '' }] }))}>
                            <Plus className="h-4 w-4 mr-2" /> Add variation line
                          </Button>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="image" className="text-sm font-semibold text-gray-700">Product Images <span className="font-normal text-gray-400">(optional)</span></Label>
                          <p className="text-xs text-gray-500">These images are a color reference gallery for customers to browse — they are not linked to variations. Leave empty to use the first variation photo as the product's cover image. Variations without their own SKU photo keep the gallery image on screen when selected.</p>
                          <div className="flex items-center gap-4">
                            <Input
                              id="image"
                              name="image"
                              type="file"
                              accept="image/*"
                              multiple
                              onChange={handleFileChange}
                              className="file:bg-black file:text-white file:border-none file:rounded-lg file:px-4 file:py-1 file:mr-4 file:font-semibold flex-1 h-30 items-center justify-center bg-white rounded-xl pt-2 pb-2 pl-3"
                            />
                          </div>

                          {formData.images.length > 0 && (
                            <div className="mt-4 p-3 bg-white rounded-xl border border-gray-200 flex items-start gap-3 flex-col">
                              <span className="text-sm text-gray-500 font-medium">Current images (new uploads will be added to these):</span>
                              <div className="flex gap-2 overflow-x-auto w-full">
                                {formData.images.map((img, idx) => (
                                  <div key={idx} className="relative h-16 w-16 rounded-lg bg-gray-100 overflow-hidden shrink-0 border border-gray-200 group">
                                    <img src={img} alt={`Current ${idx}`} className="w-full h-full object-cover" />
                                    <button
                                      type="button"
                                      className="absolute top-1 right-1 bg-red-500/80 hover:bg-red-600 text-white p-1 rounded-full transition-opacity"
                                      onClick={() => {
                                        const newImages = [...formData.images];
                                        newImages.splice(idx, 1);
                                        setFormData({ ...formData, images: newImages });
                                        if (img.includes('firebasestorage.googleapis.com')) {
                                          setImagesToDelete(prev => [...prev, img]);
                                        }
                                      }}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="pt-6 flex justify-end space-x-3 border-t border-gray-100 mt-6">
                          <Button type="button" variant="ghost" onClick={() => setIsDialogOpen(false)} className="h-11 rounded-xl text-gray-500 font-semibold px-6 hover:bg-gray-200">Cancel</Button>
                          <Button type="submit" disabled={uploadingImage} className="h-11 rounded-xl bg-black text-white hover:bg-gray-800 px-8 font-semibold shadow-md active:scale-95 transition-transform">
                            {uploadingImage ? 'Uploading...' : (editingProduct ? 'Update Product' : 'Add Product')}
                          </Button>
                        </div>
                      </form>
                    </div>
                  </DialogContent>
                </Dialog>
                </div>
              </div>

              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-gray-50">
                    <TableRow className="border-b border-gray-100">
                      <TableHead className="py-4 px-3"><span className="sr-only">Select</span></TableHead>
                      <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider">Product</TableHead>
                      <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider hidden md:table-cell">Category</TableHead>
                      <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider text-right">Cost</TableHead>
                      <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider text-right">Selling price</TableHead>
                      <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider text-right">Margin</TableHead>
                      <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider text-center">Status / Stock</TableHead>
                      <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-12">
                          <div className="flex flex-col items-center justify-center">
                            <div className="h-8 w-8 border-4 border-gray-200 border-t-black rounded-full animate-spin mb-4"></div>
                            <p className="text-gray-500 font-medium text-sm">Loading inventory...</p>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : products.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-16">
                          <div className="flex flex-col items-center justify-center text-gray-400">
                            <Box className="h-12 w-12 mb-4 opacity-20" />
                            <p className="text-gray-900 font-medium text-lg">No products found</p>
                            <p className="text-sm mt-1">Add your first product to start selling.</p>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : filteredProducts.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-16">
                          <div className="flex flex-col items-center justify-center text-gray-400">
                            <Search className="h-12 w-12 mb-4 opacity-20" />
                            <p className="text-gray-900 font-medium text-lg">No products match your search</p>
                            <p className="text-sm mt-1">Try a different name, category, or SKU.</p>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredProducts.map((product) => {
                        const unitCost = purchaseCosts[product.id] ?? product.costPrice;
                        const margin = unitCost === undefined ? null : product.price - unitCost;
                        return (
                          <TableRow key={product.id} onDoubleClick={() => setViewingProduct(product)} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors group cursor-pointer">
                            <TableCell className="px-3"><input type="checkbox" aria-label={`Select ${product.name} for WhatsApp`} checked={shareSelectedIds.includes(product.id)} onChange={(event) => setShareSelectedIds((selected) => event.target.checked ? [...selected, product.id] : selected.filter((id) => id !== product.id))} className="h-4 w-4 rounded border-gray-300 accent-emerald-700" /></TableCell>
                            <TableCell className="py-4 px-6">
                              <div className="flex items-center gap-4">
                                <div className="h-14 w-12 shrink-0 rounded-lg overflow-hidden border border-gray-100 bg-white cursor-pointer" onClick={() => window.open(getImageViewerPath(product, product.imageUrl), '_blank')}>
                                  {product.imageUrl ? <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" /> : <div className="flex h-full w-full items-center justify-center bg-gray-50 text-gray-300"><Box className="h-5 w-5" /></div>}
                                </div>
                                <div className="min-w-0">
                                  <p className="font-semibold text-gray-900 text-sm line-clamp-1">{product.name}</p>
                                  <p className="text-xs text-gray-500 mt-0.5 line-clamp-1 md:hidden">{product.category}</p>
                                  <p className="mt-1 text-xs text-gray-500">{product.variants?.length || 0} variation lines</p>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="py-4 px-6 text-sm text-gray-500 hidden md:table-cell">{product.category}</TableCell>
                            <TableCell className="py-4 px-6 text-right text-sm text-gray-500">{unitCost === undefined ? <span title="No purchase receipt recorded yet">—</span> : `₦${unitCost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</TableCell>
                            <TableCell className="py-4 px-6 text-right font-medium text-gray-900 text-sm">₦{product.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                            <TableCell className="py-4 px-6 text-right text-sm">
                              {margin === null ? <span className="text-gray-400">—</span> : <span className={margin >= 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>{`₦${margin.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</span>}
                            </TableCell>
                            <TableCell className="py-4 px-6 text-center">
                              {!product.variants?.length ? (
                                <div className="inline-flex flex-col items-center gap-1"><span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-100">Variation setup needed</span><span className="text-xs text-gray-500">{product.stock || 0} legacy units to allocate</span></div>
                              ) : product.status === 'inactive' ? (
                                <div className="inline-flex flex-col items-center gap-1"><span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-100">Inactive</span><span className="text-xs text-gray-500">{product.variants?.length ? product.variants.reduce((sum, variant) => sum + (Number(variant.stock) || 0), 0) : product.stock} units</span></div>
                              ) : (product.variants?.length ? product.variants.some((variant) => variant.stock > 0) : (product.hasOwnProperty('isAvailable') ? product.isAvailable : product.stock > 0)) ? (
                                <div className="inline-flex flex-col items-center gap-1">
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-green-50 text-green-700 border border-green-100">In Stock</span>
                                  <span className="text-xs text-gray-500">{product.variants?.length ? product.variants.reduce((sum, variant) => sum + (Number(variant.stock) || 0), 0) : product.stock} units{product.variants?.length ? ` · ${product.variants.length} variants` : ''}</span>
                                </div>
                              ) : (
                                <div className="inline-flex flex-col items-center gap-1">
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-600 border border-gray-200">Out of Stock</span>
                                  {product.variants?.length ? <span className="text-xs text-gray-500">{product.variants.length} variants</span> : null}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="py-4 px-6 text-right">
                              <div className="flex justify-end gap-2">
                                <Button variant="outline" size="icon" aria-label={`View ${product.name}`} className="h-8 w-8 rounded-lg bg-white border-gray-200 text-gray-600 hover:text-black shadow-sm" onClick={() => setViewingProduct(product)}>
                                  <Eye className="h-4 w-4" />
                                </Button>
                                <Button variant="outline" size="icon" aria-label={`Edit ${product.name}`} className="h-8 w-8 rounded-lg bg-white border-gray-200 text-gray-600 hover:text-black shadow-sm" onClick={() => openEditDialog(product)}>
                                  <Pencil className="h-4 w-4" />
                                </Button>
                                <Button variant="outline" size="icon" aria-label={`${product.status === 'inactive' ? 'Activate' : 'Deactivate'} ${product.name}`} title={product.status === 'inactive' ? 'Activate product' : 'Deactivate product'} className={`h-8 w-8 rounded-lg bg-white shadow-sm ${product.status === 'inactive' ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50' : 'border-amber-200 text-amber-700 hover:bg-amber-50'}`} onClick={() => void toggleProductStatus(product)}>
                                  <Power className="h-4 w-4" />
                                </Button>
                                <Button variant="outline" size="icon" aria-label={`Delete ${product.name}`} className="h-8 w-8 rounded-lg bg-white border-gray-200 text-red-500 hover:text-white hover:bg-red-500 hover:border-red-500 shadow-sm transition-colors" onClick={() => handleDelete(product.id)}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </>}
          <Dialog open={shareDialogOpen} onOpenChange={(open) => { setShareDialogOpen(open); if (!open) { setShareQueue([]); setShareSelectedIds([]); } }}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
              <DialogHeader>
                <DialogTitle>Share products to WhatsApp</DialogTitle>
                <DialogDescription>Share one product at a time. Only photos for variations with stock are included; review the WhatsApp share sheet and choose your group.</DialogDescription>
              </DialogHeader>
              {currentShareProduct && <div className="space-y-4">
                <div className="flex items-center justify-between text-sm text-gray-500"><span>Product {shareIndex + 1} of {shareQueue.length}</span><span>{currentShareImages.length} available photo{currentShareImages.length === 1 ? '' : 's'}</span></div>
                <div className="rounded-xl border border-gray-200 p-4">
                  <div className="flex gap-3"><img src={currentShareImages[0] || currentShareProduct.imageUrl} alt={currentShareProduct.name} className="h-20 w-16 rounded-md bg-gray-100 object-cover" /><div className="min-w-0"><h3 className="font-semibold text-gray-900">{currentShareProduct.name}</h3><p className="mt-1 font-semibold">₦{Number(currentShareProduct.price).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p><p className="mt-1 text-xs text-gray-500">{currentShareVariants.length ? `Available: ${currentShareVariants.map((variant) => getVariantLabel(variant, currentShareProduct.variationAttributes)).join(', ')}` : 'Available stock'}</p></div></div>
                  {currentShareImageSelections.length > 0 && <div className="mt-3 flex gap-2 overflow-x-auto">{currentShareImageSelections.map((selection, index) => <img key={`${selection.imageUrl}-${index}`} src={selection.imageUrl} alt={`${currentShareProduct.name} available variation ${index + 1}`} className="h-20 w-16 shrink-0 rounded object-cover" />)}</div>}
                  {!currentShareImages.length && <p className="mt-3 text-sm text-amber-700">No available photos found for this item.</p>}
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <Button type="button" variant="outline" disabled={shareIndex === 0 || shareBusy} onClick={() => setShareIndex((index) => Math.max(0, index - 1))}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" disabled={shareBusy} onClick={() => { if (shareIndex + 1 < shareQueue.length) setShareIndex((index) => index + 1); else setShareDialogOpen(false); }}>{shareIndex + 1 < shareQueue.length ? 'Skip' : 'Finish'}</Button>
                    <Button type="button" disabled={shareBusy || sharePreparing || !preparedShareFiles.length} onClick={shareCurrentProduct} className="bg-emerald-700 text-white hover:bg-emerald-800"><Share2 className="mr-2 h-4 w-4" />{sharePreparing ? 'Loading photos…' : shareBusy ? 'Opening share…' : 'Share product'}</Button>
                    <Button type="button" variant="outline" disabled={shareIndex + 1 >= shareQueue.length || shareBusy} onClick={() => setShareIndex((index) => Math.min(shareQueue.length - 1, index + 1))}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button>
                  </div>
                </div>
                <p className="text-xs text-gray-500">WhatsApp requires you to choose the group and confirm sending. Your stock is not changed by sharing.</p>
              </div>}
            </DialogContent>
          </Dialog>
          <Dialog open={!!viewingProduct} onOpenChange={(open) => { if (!open) setViewingProduct(null); }}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
              <DialogHeader><DialogTitle>{viewingProduct?.name}</DialogTitle><DialogDescription>Product details, gallery, and variation stock.</DialogDescription></DialogHeader>
              {viewingProduct && <div className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-[160px_1fr]"><img src={viewingProduct.imageUrl} alt={viewingProduct.name} className="h-48 w-full rounded-lg bg-gray-100 object-cover sm:h-40" /><div className="space-y-2 text-sm"><p className="text-gray-600">{viewingProduct.description}</p><p><span className="text-gray-500">Category:</span> {viewingProduct.category || '—'}</p><p><span className="text-gray-500">Selling price:</span> ₦{Number(viewingProduct.price).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</p><p><span className="text-gray-500">Status:</span> {viewingProduct.status || 'active'}</p></div></div>
                {!!viewingProduct.images?.length && <div><h3 className="mb-2 text-sm font-semibold">Product images</h3><div className="flex gap-2 overflow-x-auto">{viewingProduct.images.map((image, index) => <img key={`${image}-${index}`} src={image} alt={`${viewingProduct.name} ${index + 1}`} className="h-24 w-20 shrink-0 rounded-md object-cover" />)}</div></div>}
                <div><h3 className="mb-2 text-sm font-semibold">Variations and stock</h3>{viewingProduct.variants?.length ? <div className="divide-y rounded-lg border">{viewingProduct.variants.map((variant) => <div key={variant.id} className="flex items-center gap-3 p-3"><img src={variant.imageUrl || viewingProduct.imageUrl} alt={getVariantLabel(variant, viewingProduct.variationAttributes)} className="h-14 w-12 rounded object-cover" /><div className="min-w-0 flex-1"><p className="font-medium">{getVariantLabel(variant, viewingProduct.variationAttributes)}</p><p className="text-xs text-gray-500">{Object.entries(variant.attributes || {}).map(([key, value]) => `${key}: ${value}`).join(' · ')}</p></div><span className="shrink-0 text-sm font-semibold">{variant.stock} units</span></div>)}</div> : <p className="text-sm text-gray-500">No variation stock configured.</p>}</div>
              </div>}
            </DialogContent>
          </Dialog>
          <Dialog open={isOutOfStockDialogOpen} onOpenChange={setIsOutOfStockDialogOpen}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
              <DialogHeader>
                <DialogTitle>Out of stock items</DialogTitle>
                <DialogDescription>{outOfStockProducts.length} item{outOfStockProducts.length === 1 ? '' : 's'} currently unavailable. Double-click an item for full details.</DialogDescription>
              </DialogHeader>
              {outOfStockProducts.length === 0 ? (
                <p className="rounded-lg border border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">Nothing is out of stock right now.</p>
              ) : (
                <div className="divide-y rounded-lg border">
                  {outOfStockProducts.map((product) => {
                    const variationLabels = product.variants?.length
                      ? product.variants.map((variant) => getVariantLabel(variant, product.variationAttributes))
                      : [];
                    const openDetails = () => { setIsOutOfStockDialogOpen(false); setViewingProduct(product); };
                    return (
                      <div key={product.id} onDoubleClick={openDetails} className="flex cursor-pointer items-center gap-3 p-3 hover:bg-gray-50">
                        <button type="button" aria-label={`Open image for ${product.name}`} disabled={!product.imageUrl} onClick={() => window.open(getImageViewerPath(product, product.imageUrl), '_blank')} className="h-16 w-14 shrink-0 overflow-hidden rounded-md border border-gray-200 bg-gray-100 disabled:cursor-default">
                          {product.imageUrl ? <img src={product.imageUrl} alt={product.name} className="h-full w-full object-cover" referrerPolicy="no-referrer" /> : <span className="flex h-full w-full items-center justify-center text-gray-300"><Box className="h-5 w-5" /></span>}
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="break-words font-medium text-gray-900">{product.name}</p>
                          <p className="mt-1 text-xs text-gray-500">{product.category || 'Uncategorised'} · ₦{Number(product.price).toLocaleString('en-NG', { minimumFractionDigits: 2 })} · {product.status === 'inactive' ? 'Inactive' : 'Active'}</p>
                          <p className="mt-1 line-clamp-2 text-xs text-orange-700">{variationLabels.length ? `0 units · ${variationLabels.join(', ')}` : `${Number(product.stock) || 0} legacy units · variation setup needed`}</p>
                        </div>
                        <Button type="button" variant="outline" size="icon" aria-label={`View ${product.name}`} onClick={openDetails} className="h-8 w-8 shrink-0 rounded-lg"><Eye className="h-4 w-4" /></Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </DialogContent>
          </Dialog>
        </main>
      </div>
    </div>
  );
};
