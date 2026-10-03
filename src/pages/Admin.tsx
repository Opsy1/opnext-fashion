import React, { useEffect, useState } from 'react';
import { collection, getDocs, addDoc, deleteDoc, doc, runTransaction } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { db, storage } from '../lib/firebase';
import { Product, ProductVariation, ProductVariant } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { Navigate } from 'react-router-dom';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Plus, Pencil, Trash2, Box, Tag, RefreshCw, ClipboardList, BarChart3, ShoppingCart, CreditCard, Users, LayoutDashboard, Truck, Store, Contact, FileText, Settings, Landmark, Menu, X } from 'lucide-react';
import { toast } from 'sonner';
import { getImageViewerPath } from '../lib/utils';
import { AdminOperations } from '../components/AdminOperations';
import { AdminNotifications } from '../components/AdminNotifications';
import { getVariantLabel, normalizeProduct } from '../lib/products';
import { marginPercent } from '../lib/costing';

type AdminSection = 'overview' | 'orders' | 'inventory' | 'purchases' | 'sales' | 'pos' | 'payments' | 'staff' | 'vendors' | 'customers' | 'reports' | 'settings';

export const Admin = () => {
  const { user, isAdmin, canAccessAdmin, canSell } = useAuth();
  const [activeTab, setActiveTab] = useState<AdminSection>(canAccessAdmin && !isAdmin ? 'orders' : 'overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [purchaseCosts, setPurchaseCosts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [variantImageFiles, setVariantImageFiles] = useState<Record<string, File>>({});
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imagesToDelete, setImagesToDelete] = useState<string[]>([]);
  const [newAttributeName, setNewAttributeName] = useState('');

  const totalStock = products.reduce((sum, product) => sum + (product.variants || []).reduce((variantSum, variant) => variantSum + Math.max(0, Number(variant.stock) || 0), 0), 0);
  const legacyStock = products.reduce((sum, product) => sum + (!product.variants?.length ? Math.max(0, Number(product.stock) || 0) : 0), 0);
  const skuCount = products.reduce((sum, product) => sum + (product.variants?.length || 0), 0);
  const outOfStockCount = products.filter((product) => product.variants?.length
    ? product.variants.every((variant) => Number(variant.stock) <= 0)
    : (product.hasOwnProperty('isAvailable') ? !product.isAvailable : product.stock === 0)).length;

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    price: '',
    imageUrl: '',
    images: [] as string[],
    category: '',
    status: 'active' as 'active' | 'inactive',
    isAvailable: true,
    variationAttributes: [] as string[],
    variations: [] as ProductVariation[],
    variants: [] as ProductVariant[]
  });

  useEffect(() => {
    fetchProducts();
  }, []);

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
      const querySnapshot = await getDocs(collection(db, 'products'));
      const productsData = querySnapshot.docs.map((snapshot) => normalizeProduct(snapshot.id, snapshot.data() as any));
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

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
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

    if (formData.variationAttributes.length === 0 || formData.variants.length === 0) {
      toast.error('Add at least one attribute and one stocked variation line.');
      return;
    }
    const normalizedAttributes = formData.variationAttributes.map((attribute) => attribute.trim());
    const signatures = new Set<string>();
    for (const variant of formData.variants) {
      const values = normalizedAttributes.map((attribute) => variant.attributes[attribute]?.trim() || '');
      if (values.some((value) => !value)) {
        toast.error('Complete every configured attribute for each variation line.');
        return;
      }
      const signature = JSON.stringify(values.map((value) => value.toLocaleLowerCase()));
      if (signatures.has(signature)) {
        toast.error('Each variation attribute combination must be unique.');
        return;
      }
      signatures.add(signature);
    }

    let finalImages = [...formData.images];

    try {
      if (imageFiles.length > 0) {
        setUploadingImage(true);
        try {
          const uploadedUrls = await Promise.all(
            imageFiles.map(async (file) => {
              const imageRef = ref(storage, `products/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`);
              const snapshot = await uploadBytes(imageRef, file);
              return await getDownloadURL(snapshot.ref);
            })
          );
          finalImages = [...finalImages, ...uploadedUrls];
        } catch (uploadError: any) {
          console.error("Storage upload error:", uploadError);
          setUploadingImage(false);
          toast.error(`Image upload failed: ${uploadError?.message || String(uploadError)}`);
          return;
        }
      } else if (finalImages.length === 0 && !editingProduct) {
        toast.error("Please provide an image URL or upload an image.");
        return;
      }

      let finalImageUrl = finalImages.length > 0 ? finalImages[0] : '';
      if (!finalImageUrl) {
        toast.error("Product must have at least one image.");
        setUploadingImage(false);
        return;
      }

      setUploadingImage(true);
      const variantsWithImages = await Promise.all(formData.variants.map(async (variant) => {
        const imageFile = variantImageFiles[variant.id];
        let imageUrl = variant.imageUrl || '';
        if (imageFile) {
          const imageRef = ref(storage, `products/variants/${Date.now()}_${crypto.randomUUID()}_${imageFile.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`);
          const snapshot = await uploadBytes(imageRef, imageFile);
          imageUrl = await getDownloadURL(snapshot.ref);
        }
        return { ...variant, imageUrl };
      }));

      const productData = {
        name: formData.name,
        description: formData.description,
        price: parseFloat(formData.price),
        imageUrl: finalImageUrl,
        images: finalImages,
        category: formData.category,
        status: formData.status,
        stock: editingProduct?.stock || 0,
        isAvailable: editingProduct?.isAvailable ?? true,
        createdAt: editingProduct ? (editingProduct.createdAt || Date.now()) : Date.now(),
        variationAttributes: normalizedAttributes,
        variations: [],
        variants: variantsWithImages.map((variant) => ({
          id: variant.id || crypto.randomUUID(),
          attributes: Object.fromEntries(normalizedAttributes.map((attribute) => [attribute, variant.attributes[attribute].trim()])),
          label: getVariantLabel({ ...variant, attributes: variant.attributes }, normalizedAttributes),
          stock: variant.stock,
          imageUrl: variant.imageUrl || finalImageUrl,
        }))
      };

      if (editingProduct) {
        const productRef = doc(db, 'products', editingProduct.id);
        await runTransaction(db, async (transaction) => {
          const snapshot = await transaction.get(productRef);
          if (!snapshot.exists()) throw new Error('This product no longer exists. Refresh inventory and try again.');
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
          const variants = productData.variants.map((variant) => ({
            ...variant,
            stock: currentVariants.find((current) => current.id === variant.id)?.stock ?? variant.stock,
          }));
          const stock = variants.length
            ? variants.reduce((sum, variant) => sum + Math.max(0, Number(variant.stock) || 0), 0)
            : 0;
          transaction.update(productRef, {
            ...productData,
            variants,
            variationAttributes: normalizedAttributes,
            variations: [],
            stock,
            isAvailable: variants.length ? stock > 0 : (snapshot.data().isAvailable ?? stock > 0),
          });
        });
        
        // Delete images from storage that were removed during edit
        for (const url of imagesToDelete) {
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
        await addDoc(collection(db, 'products'), productData);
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

  const openEditDialog = (product: Product) => {
    setEditingProduct(product);
    setNewAttributeName('');
    setFormData({
      name: product.name,
      description: product.description,
      price: product.price.toString(),
      imageUrl: product.imageUrl,
      images: product.images && product.images.length > 0 ? product.images : (product.imageUrl ? [product.imageUrl] : []),
      category: product.category,
      status: product.status || 'active',
      isAvailable: product.isAvailable ?? product.stock > 0,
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
    setNewAttributeName('');
    setFormData({
      name: '',
      description: '',
      price: '',
      imageUrl: '',
      images: [],
      category: '',
      status: 'active',
      isAvailable: true,
      variationAttributes: [],
      variations: [],
      variants: []
    });
    setImageFiles([]);
    setImagesToDelete([]);
    setVariantImageFiles({});
  };

  if (!user || !canAccessAdmin) {
    return <Navigate to="/" />;
  }

  const navigationGroups: { label: string; items: { id: AdminSection; label: string; icon: React.ComponentType<{ className?: string }> }[] }[] = isAdmin ? [
    { label: 'Workspace', items: [
      { id: 'overview' as AdminSection, label: 'Dashboard', icon: LayoutDashboard },
      { id: 'orders' as AdminSection, label: 'Orders', icon: ClipboardList },
      { id: 'pos' as AdminSection, label: 'Sales / POS', icon: ShoppingCart },
      { id: 'sales' as AdminSection, label: 'Sales History', icon: BarChart3 },
    ] },
    { label: 'Stock control', items: [
      { id: 'inventory' as AdminSection, label: 'Items & Inventory', icon: Box },
      { id: 'purchases' as AdminSection, label: 'Purchases', icon: Truck },
      { id: 'vendors' as AdminSection, label: 'Vendors', icon: Store },
    ] },
    { label: 'Business', items: [
      { id: 'customers' as AdminSection, label: 'Customers', icon: Contact },
      { id: 'payments' as AdminSection, label: 'Payment Accounts', icon: Landmark },
      { id: 'reports' as AdminSection, label: 'Reports', icon: FileText },
      { id: 'settings' as AdminSection, label: 'Settings', icon: Settings },
      { id: 'staff' as AdminSection, label: 'Staff Access', icon: Users },
    ] },
  ] : [{
    label: canSell ? 'Store operations' : 'Fulfillment',
    items: [
      ...(canSell ? [{ id: 'pos' as AdminSection, label: 'Sales / POS', icon: ShoppingCart }] : []),
      { id: 'orders' as AdminSection, label: 'Orders', icon: ClipboardList },
    ],
  }];
  const activeSectionLabel = navigationGroups.flatMap((group) => group.items).find((item) => item.id === activeTab)?.label || 'Admin';
  const unavailableSections = ['customers', 'reports', 'settings'];

  return (
    <div className="flex min-h-screen flex-1 bg-[#f4f5f4]">
      {sidebarOpen && <button type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} className="fixed inset-0 z-40 bg-black/40 md:hidden" />}

      <aside id="admin-sidebar" className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-gray-200 bg-white transition-transform duration-200 md:sticky md:top-0 md:z-auto md:h-screen md:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex h-20 items-center gap-3 border-b border-gray-100 px-5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-gray-100 bg-white p-1">
            <img src="https://i.postimg.cc/6qp3stQK/Opnext-Style2.png" alt="Opnext Style logo" className="h-full w-full object-contain" />
          </div>
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-bold text-gray-900">Opnext Style</p><p className="truncate text-xs text-gray-500">{isAdmin ? 'Manager workspace' : 'Store operations'}</p></div>
          <button type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} className="-mr-2 p-2 text-gray-500 hover:text-gray-900 md:hidden"><X className="h-5 w-5" /></button>
        </div>
        <nav aria-label="Admin sections" className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
          {navigationGroups.map((group) => <div key={group.label}>
            <p className="px-3 pb-2 text-[11px] font-semibold uppercase text-gray-400">{group.label}</p>
            <div className="space-y-1">{group.items.map((item) => {
              const Icon = item.icon;
              const isUnavailable = unavailableSections.includes(item.id);
              return <button key={item.id} type="button" onClick={() => { setActiveTab(item.id); setSidebarOpen(false); }} aria-current={activeTab === item.id ? 'page' : undefined} aria-disabled={isUnavailable || undefined} className={`flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-left text-sm transition-colors ${activeTab === item.id ? 'bg-gray-900 font-semibold text-white' : isUnavailable ? 'text-gray-400 hover:bg-gray-50 hover:text-gray-600' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'}`}><Icon className="h-4 w-4 shrink-0" /><span className="flex-1">{item.label}</span>{isUnavailable && <span className="text-[10px]">Soon</span>}</button>;
            })}</div>
          </div>)}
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
          <span className="hidden truncate text-gray-600 sm:inline-block">{user.email}</span>
          <AdminNotifications userId={user.uid} onViewOrders={() => setActiveTab('orders')} />
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-gray-100 font-bold text-gray-900">
            {user.email?.charAt(0).toUpperCase() || 'U'}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
        {unavailableSections.includes(activeTab) && <section className="rounded-lg border border-dashed border-gray-300 bg-white px-6 py-16 text-center"><h2 className="text-lg font-semibold text-gray-900">{activeSectionLabel}</h2><p className="mt-2 text-sm text-gray-500">This section is not available yet.</p></section>}

        {/* Stats Section */}
        {isAdmin && activeTab === 'overview' && <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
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
            <div className="text-3xl font-extrabold text-gray-900">
              ₦{products.length > 0 ? (products.reduce((sum, p) => sum + p.price, 0) / products.length).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '0.00'}
            </div>
            <div className="mt-2 text-sm font-medium text-gray-400">Per item average</div>
          </div>

          <div className="bg-white p-6 rounded-2xl border border-gray-100 shadow-[0_2px_10px_rgb(0,0,0,0.02)] transition-transform hover:-translate-y-1 duration-300">
            <div className="flex justify-between items-start mb-4">
              <div className="text-sm font-semibold text-gray-500 uppercase tracking-wider text-orange-500">Out of Stock</div>
              <div className="p-2 bg-orange-50 rounded-lg text-orange-600"><Box className="h-4 w-4" /></div>
            </div>
            <div className="text-3xl font-extrabold text-gray-900">
              {outOfStockCount}
            </div>
            <div className="mt-2 text-sm font-medium text-orange-500">Items unavailable</div>
          </div>

          <div className="bg-amber-50 p-6 rounded-2xl border border-amber-100">
            <div className="text-sm font-semibold text-amber-800 uppercase">Legacy units</div>
            <div className="mt-4 text-3xl font-extrabold text-amber-950">{legacyStock.toLocaleString()}</div>
            <div className="mt-2 text-sm text-amber-800">Need variation allocation</div>
          </div>
        </div>}

        <AdminOperations products={products} operatorId={user.uid} isManager={isAdmin} canSell={isAdmin || canSell} activeTab={activeTab} onInventoryChanged={fetchProducts} onPurchaseCostsChange={setPurchaseCosts} />

        {/* Inventory Table Section */}
        {isAdmin && activeTab === 'inventory' && <>
        <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-center bg-white gap-4">
            <div>
              <h2 className="text-xl font-bold text-gray-900">Product Inventory</h2>
              <p className="text-sm text-gray-500 mt-1">Manage all your products, pricing, and stock.</p>
            </div>
            <Dialog open={isDialogOpen} onOpenChange={(open) => {
              setIsDialogOpen(open);
              if (!open) resetForm();
            }}>
              <DialogTrigger render={
                <Button className="bg-black text-white hover:bg-gray-800 rounded-full h-11 px-6 shadow-md transition-all">
                  <Plus className="mr-2 h-4 w-4" /> Add Product
                </Button>
              } />

              <DialogContent className="sm:max-w-[550px] rounded-3xl p-0 border-none shadow-2xl overflow-hidden">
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
                      <Label htmlFor="description" className="text-sm font-semibold text-gray-700">Description</Label>
                      <Input id="description" name="description" value={formData.description} onChange={handleInputChange} required className="h-11 rounded-xl bg-white" placeholder="Product details..." />
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="price" className="text-sm font-semibold text-gray-700">Price (₦)</Label>
                        <Input id="price" name="price" type="number" step="0.01" min="0" value={formData.price} onChange={handleInputChange} required className="h-11 rounded-xl bg-white" placeholder="0.00" />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="itemStatus" className="text-sm font-semibold text-gray-700">Catalog status</Label>
                        <select id="itemStatus" value={formData.status} onChange={(event) => setFormData((current) => ({ ...current, status: event.target.value as 'active' | 'inactive' }))} className="flex h-11 w-full items-center justify-between rounded-xl border border-input bg-white px-3 py-2 text-sm">
                          <option value="active">Active</option>
                          <option value="inactive">Inactive</option>
                        </select>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="category" className="text-sm font-semibold text-gray-700">Category</Label>
                      <Input id="category" name="category" value={formData.category} onChange={handleInputChange} required className="h-11 rounded-xl bg-white" placeholder="e.g. Accessories" />
                    </div>
                    <div className="space-y-3">
                      <div>
                        <Label className="text-sm font-semibold text-gray-700">Variation attributes</Label>
                        <p className="text-xs text-gray-500 mt-1">Choose the attributes this item uses, then add only the combinations you actually stock. Prices belong to the item and are shared by every variation.</p>
                      </div>
                      {editingProduct && !editingProduct.variants?.length && Number(editingProduct.stock) > 0 && <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">This older item has {editingProduct.stock} units recorded without variation details. Allocate those units across the new lines; the total must equal {editingProduct.stock}. This is a one-time migration, not a stock adjustment.</p>}
                      <div className="flex flex-wrap gap-2">
                        {formData.variationAttributes.map((attribute) => <span key={attribute} className="inline-flex items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-1.5 text-sm">{attribute}<button type="button" disabled={formData.variants.some((variant) => variant.stock > 0)} aria-label={`Remove ${attribute} attribute`} onClick={() => setFormData((prev) => ({ ...prev, variationAttributes: prev.variationAttributes.filter((entry) => entry !== attribute), variants: prev.variants.map((variant) => { const attributes = { ...variant.attributes }; delete attributes[attribute]; return { ...variant, attributes }; }) }))} className="text-gray-400 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40">×</button></span>)}
                      </div>
                      <div className="flex gap-2">
                        <Input value={newAttributeName} onChange={(event) => setNewAttributeName(event.target.value)} placeholder="Attribute name, e.g. Size or Color" className="max-w-sm" />
                        <Button type="button" variant="outline" disabled={!newAttributeName.trim() || formData.variationAttributes.some((entry) => entry.toLowerCase() === newAttributeName.trim().toLowerCase()) || formData.variants.some((variant) => variant.stock > 0)} onClick={() => { const attribute = newAttributeName.trim(); setFormData((prev) => ({ ...prev, variationAttributes: [...prev.variationAttributes, attribute], variants: prev.variants.map((variant) => ({ ...variant, attributes: { ...variant.attributes, [attribute]: '' } })) })); setNewAttributeName(''); }}><Plus className="mr-2 h-4 w-4" />Add attribute</Button>
                      </div>
                      {formData.variants.map((variant, index) => (
                        <div key={variant.id || index} className="grid grid-cols-2 gap-3 rounded-xl border border-gray-200 bg-white p-3 sm:grid-cols-[repeat(auto-fit,minmax(130px,1fr))]">
                          {formData.variationAttributes.map((attribute) => <div key={attribute} className="space-y-1"><Label className="text-xs text-gray-500">{attribute}</Label><Input value={variant.attributes?.[attribute] || ''} placeholder={`Enter ${attribute.toLowerCase()}`} disabled={!!editingProduct && Number(variant.stock) > 0} onChange={(event) => setFormData((prev) => ({ ...prev, variants: prev.variants.map((item, itemIndex) => itemIndex === index ? { ...item, attributes: { ...item.attributes, [attribute]: event.target.value } } : item) }))} /></div>)}
                          <div className="space-y-1">
                            <Label className="text-xs text-gray-500">SKU photo</Label>
                            <Input type="file" accept="image/*" onChange={(event) => {
                              const file = event.target.files?.[0];
                              if (file) setVariantImageFiles((current) => ({ ...current, [variant.id]: file }));
                            }} className="h-10 text-xs" />
                            {variant.imageUrl && !variantImageFiles[variant.id] && <img src={variant.imageUrl} alt={`${getVariantLabel(variant, formData.variationAttributes)} SKU`} className="mt-1 h-12 w-12 rounded border object-cover" />}
                            {variantImageFiles[variant.id] && <p className="truncate text-xs text-emerald-700">{variantImageFiles[variant.id].name}</p>}
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-gray-500">{editingProduct && !editingProduct.variants?.length && Number(editingProduct.stock) > 0 ? 'Allocate legacy units' : 'On hand'}</Label>
                            {editingProduct && !editingProduct.variants?.length && Number(editingProduct.stock) > 0
                              ? <Input type="number" min="0" step="1" value={variant.stock} onChange={(event) => setFormData((prev) => ({ ...prev, variants: prev.variants.map((item, itemIndex) => itemIndex === index ? { ...item, stock: Number(event.target.value) } : item) }))} />
                              : <div className="flex h-10 items-center rounded-md border border-gray-200 bg-gray-50 px-3 text-sm font-semibold text-gray-700">{Number(variant.stock) || 0} units</div>}
                          </div>
                          <Button type="button" variant="ghost" size="icon" aria-label="Remove variation" disabled={!!editingProduct && Number(variant.stock) > 0} onClick={() => setFormData((prev) => ({ ...prev, variants: prev.variants.filter((_, itemIndex) => itemIndex !== index) }))} className="h-10 w-10 text-red-500 hover:bg-red-50">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                      <Button type="button" variant="outline" size="sm" disabled={formData.variationAttributes.length === 0} onClick={() => setFormData((prev) => ({ ...prev, variants: [...prev.variants, { id: crypto.randomUUID(), attributes: Object.fromEntries(prev.variationAttributes.map((attribute) => [attribute, ''])), stock: 0, imageUrl: '' }] }))}>
                        <Plus className="h-4 w-4 mr-2" /> Add variation line
                      </Button>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="image" className="text-sm font-semibold text-gray-700">Product Images</Label>
                      <div className="flex items-center gap-4">
                        <Input
                          id="image"
                          name="image"
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={handleFileChange}
                          required={!editingProduct && !formData.imageUrl}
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

          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-gray-50">
                <TableRow className="border-b border-gray-100">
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
                    <TableCell colSpan={7} className="text-center py-12">
                      <div className="flex flex-col items-center justify-center">
                        <div className="h-8 w-8 border-4 border-gray-200 border-t-black rounded-full animate-spin mb-4"></div>
                        <p className="text-gray-500 font-medium text-sm">Loading inventory...</p>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : products.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-16">
                      <div className="flex flex-col items-center justify-center text-gray-400">
                        <Box className="h-12 w-12 mb-4 opacity-20" />
                        <p className="text-gray-900 font-medium text-lg">No products found</p>
                        <p className="text-sm mt-1">Add your first product to start selling.</p>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  products.map((product) => {
                    const unitCost = purchaseCosts[product.id] ?? product.costPrice;
                    const margin = unitCost === undefined ? null : marginPercent(product.price, unitCost);
                    return (
                    <TableRow key={product.id} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors group">
                      <TableCell className="py-4 px-6">
                        <div className="flex items-center gap-4">
                          <div className="h-14 w-12 shrink-0 rounded-lg overflow-hidden border border-gray-100 bg-white cursor-pointer" onClick={() => window.open(getImageViewerPath(product, product.imageUrl), '_blank')}>
                            <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                          </div>
                          <div>
                            <p className="font-semibold text-gray-900 text-sm line-clamp-1">{product.name}</p>
                            <p className="text-xs text-gray-500 mt-0.5 line-clamp-1 md:hidden">{product.category}</p>
                            {!!product.variants?.length && <div className="mt-2 flex max-w-[420px] gap-2 overflow-x-auto pb-1">{product.variants.map((variant) => <div key={variant.id} className="flex min-w-[120px] items-center gap-2 rounded-md border border-gray-200 bg-white p-1.5"><img src={variant.imageUrl || product.imageUrl} alt={getVariantLabel(variant, product.variationAttributes)} className="h-10 w-9 shrink-0 rounded object-cover" /><span className="min-w-0"><span className="block truncate text-[11px] font-medium text-gray-700">{getVariantLabel(variant, product.variationAttributes)}</span><span className="block text-[11px] text-gray-500">{variant.stock} on hand</span></span></div>)}</div>}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="py-4 px-6 text-sm text-gray-500 hidden md:table-cell">{product.category}</TableCell>
                      <TableCell className="py-4 px-6 text-right text-sm text-gray-500">{unitCost === undefined ? <span title="No purchase receipt recorded yet">—</span> : `₦${unitCost.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}</TableCell>
                      <TableCell className="py-4 px-6 text-right font-medium text-gray-900 text-sm">₦{product.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                      <TableCell className="py-4 px-6 text-right text-sm">
                        {margin === null ? <span className="text-gray-400">—</span> : <span className={margin >= 0 ? 'font-semibold text-emerald-700' : 'font-semibold text-red-600'}>{margin.toFixed(1)}%</span>}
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
                          <Button variant="outline" size="icon" aria-label={`Edit ${product.name}`} className="h-8 w-8 rounded-lg bg-white border-gray-200 text-gray-600 hover:text-black shadow-sm" onClick={() => openEditDialog(product)}>
                            <Pencil className="h-4 w-4" />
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
      </main>
      </div>
    </div>
  );
};
