import React, { useEffect, useState } from 'react';
import { collection, getDocs, addDoc, deleteDoc, doc, updateDoc } from 'firebase/firestore';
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
import { Plus, Pencil, Trash2, Box, Tag, RefreshCw, ClipboardList, BarChart3, ShoppingCart, CreditCard, Users, LayoutDashboard } from 'lucide-react';
import { toast } from 'sonner';
import { getImageViewerPath } from '../lib/utils';
import { AdminOperations } from '../components/AdminOperations';

export const Admin = () => {
  const { user, isAdmin, canAccessAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState<'overview' | 'orders' | 'inventory' | 'sales' | 'pos' | 'payments' | 'staff'>(canAccessAdmin && !isAdmin ? 'orders' : 'overview');
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imagesToDelete, setImagesToDelete] = useState<string[]>([]);

  const totalStock = products.reduce((sum, product) => sum + (product.variants?.length
    ? product.variants.reduce((variantSum, variant) => variantSum + Math.max(0, Number(variant.stock) || 0), 0)
    : Math.max(0, Number(product.stock) || 0)), 0);
  const skuCount = products.reduce((sum, product) => sum + (product.variants?.length || 1), 0);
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
    isAvailable: true,
    variations: [] as ProductVariation[],
    variants: [] as ProductVariant[]
  });

  useEffect(() => {
    fetchProducts();
  }, []);

  const fetchProducts = async () => {
    try {
      const querySnapshot = await getDocs(collection(db, 'products'));
      const productsData = querySnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as Product[];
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

      const productData = {
        name: formData.name,
        description: formData.description,
        price: parseFloat(formData.price),
        imageUrl: finalImageUrl,
        images: finalImages,
        category: formData.category,
        stock: formData.variants.length > 0
          ? formData.variants.reduce((sum, variant) => sum + Math.max(0, Number(variant.stock) || 0), 0)
          : (formData.isAvailable ? 1 : 0),
        isAvailable: formData.variants.length > 0
          ? formData.variants.some((variant) => Number(variant.stock) > 0)
          : formData.isAvailable,
        createdAt: editingProduct ? (editingProduct.createdAt || Date.now()) : Date.now(),
        variations: formData.variants.length > 0 ? [] : formData.variations,
        variants: formData.variants.map((variant) => ({
          id: variant.id || crypto.randomUUID(),
          label: variant.label.trim() || [variant.size, variant.color].filter(Boolean).join(' / ') || 'Standard',
          size: variant.size?.trim() || '',
          color: variant.color?.trim() || '',
          stock: Math.max(0, Math.floor(Number(variant.stock) || 0)),
          priceModifier: Number(variant.priceModifier) || 0,
        }))
      };

      if (editingProduct) {
        await updateDoc(doc(db, 'products', editingProduct.id), productData);
        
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
    setFormData({
      name: product.name,
      description: product.description,
      price: product.price.toString(),
      imageUrl: product.imageUrl,
      images: product.images && product.images.length > 0 ? product.images : (product.imageUrl ? [product.imageUrl] : []),
      category: product.category,
      isAvailable: product.isAvailable ?? product.stock > 0,
      variations: product.variations || [],
      variants: product.variants || []
    });
    setImagesToDelete([]);
    setIsDialogOpen(true);
  };

  const resetForm = () => {
    setEditingProduct(null);
    setFormData({
      name: '',
      description: '',
      price: '',
      imageUrl: '',
      images: [],
      category: '',
      isAvailable: true,
      variations: [],
      variants: []
    });
    setImageFiles([]);
    setImagesToDelete([]);
  };

  if (!user || !canAccessAdmin) {
    return <Navigate to="/" />;
  }

  return (
    <div className="flex-1 flex flex-col bg-gray-50 min-h-screen">
      <header className="h-20 bg-white border-b border-gray-100 flex items-center justify-between px-8 shrink-0 relative z-10 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="h-12 w-12 overflow-hidden rounded-xl bg-gray-50 flex items-center justify-center border border-gray-100 shadow-sm">
              <img 
                 src="https://i.postimg.cc/cCRxGvr3/Top-Men-Fashion-Logo-Only.png"
                 alt="Opnext Style logo"
                 className="h-full w-full object-cover scale-[2.2] object-[center_10%] transform"
               />
          </div>
          <div>
            <h1 className="text-lg font-bold text-gray-900 leading-tight">Admin Console</h1>
            <p className="text-xs text-gray-500 font-medium">{isAdmin ? 'Manager console' : 'Order fulfillment console'}</p>
          </div>
        </div>
        <div className="flex items-center gap-4 text-sm font-medium">
          <span className="text-gray-600 hidden sm:inline-block">{user.email}</span>
          <div className="w-10 h-10 bg-gray-100 text-gray-900 rounded-full flex items-center justify-center font-bold border border-gray-200">
            {user.email?.charAt(0).toUpperCase() || 'U'}
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 overflow-y-auto px-4 pb-24 py-6 sm:px-6 lg:px-8">

        <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto border-b border-gray-200">
          {(isAdmin ? [
            { id: 'overview', label: 'Overview', icon: LayoutDashboard },
            { id: 'orders', label: 'Orders', icon: ClipboardList },
            { id: 'inventory', label: 'Inventory', icon: Box },
            { id: 'sales', label: 'Sales', icon: BarChart3 },
            { id: 'pos', label: 'Walk-in sale', icon: ShoppingCart },
            { id: 'payments', label: 'Payments', icon: CreditCard },
            { id: 'staff', label: 'Staff', icon: Users },
          ] : [{ id: 'orders', label: 'Orders', icon: ClipboardList }]).map((tab) => {
            const Icon = tab.icon;
            return <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id as typeof activeTab)} aria-current={activeTab === tab.id ? 'page' : undefined} className={`inline-flex h-12 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium transition-colors ${activeTab === tab.id ? 'border-gray-900 text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-900'}`}><Icon className="h-4 w-4" />{tab.label}</button>;
          })}
        </nav>

        {/* Stats Section */}
        {isAdmin && activeTab === 'overview' && <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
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
            <div className="mt-2 text-sm font-medium text-gray-400">{skuCount} size/color SKUs</div>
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
        </div>}

        <AdminOperations products={products} operatorId={user.uid} isManager={isAdmin} activeTab={activeTab} onInventoryChanged={fetchProducts} />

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
                        <Label htmlFor="isAvailable" className="text-sm font-semibold text-gray-700">{formData.variants.length ? 'Availability (from variant stock)' : 'Availability'}</Label>
                        <select
                          id="isAvailable"
                          name="isAvailable"
                          value={formData.isAvailable ? 'true' : 'false'}
                          onChange={(e) => setFormData({ ...formData, isAvailable: e.target.value === 'true' })}
                          disabled={formData.variants.length > 0}
                          required
                          className="flex h-11 w-full items-center justify-between rounded-xl border border-input bg-white px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-black focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <option value="true">In Stock</option>
                          <option value="false">Out of Stock</option>
                        </select>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="category" className="text-sm font-semibold text-gray-700">Category</Label>
                      <Input id="category" name="category" value={formData.category} onChange={handleInputChange} required className="h-11 rounded-xl bg-white" placeholder="e.g. Accessories" />
                    </div>
                    <div className="space-y-3">
                      <div>
                        <Label className="text-sm font-semibold text-gray-700">Variant inventory</Label>
                        <p className="text-xs text-gray-500 mt-1">Add one row for each combination you sell. Stock is tracked separately for every size and color.</p>
                      </div>
                      {formData.variants.map((variant, index) => (
                        <div key={variant.id || index} className="grid grid-cols-2 gap-3 rounded-xl border border-gray-200 bg-white p-3 sm:grid-cols-[1fr_1fr_90px_auto] sm:items-end">
                          <div className="space-y-1">
                            <Label className="text-xs text-gray-500">Size</Label>
                            <Input value={variant.size || ''} placeholder="Small" onChange={(e) => setFormData((prev) => ({ ...prev, variants: prev.variants.map((item, itemIndex) => itemIndex === index ? { ...item, size: e.target.value } : item) }))} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-gray-500">Color</Label>
                            <Input value={variant.color || ''} placeholder="Black" onChange={(e) => setFormData((prev) => ({ ...prev, variants: prev.variants.map((item, itemIndex) => itemIndex === index ? { ...item, color: e.target.value } : item) }))} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-gray-500">Quantity</Label>
                            <Input type="number" min="0" step="1" value={variant.stock} onChange={(e) => setFormData((prev) => ({ ...prev, variants: prev.variants.map((item, itemIndex) => itemIndex === index ? { ...item, stock: Number(e.target.value) } : item) }))} />
                          </div>
                          <Button type="button" variant="ghost" size="icon" aria-label="Remove variant" onClick={() => setFormData((prev) => ({ ...prev, variants: prev.variants.filter((_, itemIndex) => itemIndex !== index) }))} className="h-10 w-10 text-red-500 hover:bg-red-50">
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                      <Button type="button" variant="outline" size="sm" onClick={() => setFormData((prev) => ({ ...prev, variants: [...prev.variants, { id: crypto.randomUUID(), label: '', size: '', color: '', stock: 0 }] }))}>
                        <Plus className="h-4 w-4 mr-2" /> Add size/color stock
                      </Button>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-sm font-semibold text-gray-700">Variations (optional)</Label>
                      <p className="text-xs text-gray-500">Add the variation name and the available options. Example: Size with values S, M, L, XL.</p>
                      {formData.variations.map((v, idx) => (
                        <div key={idx} className="grid grid-cols-1 gap-3 rounded-2xl border border-gray-200 bg-white p-3 sm:grid-cols-[minmax(150px,0.9fr)_minmax(0,1.8fr)_auto] sm:items-end">
                          <div className="space-y-2 min-w-0">
                            <Label className="text-xs font-semibold uppercase tracking-wide text-gray-500">Variation name</Label>
                            <Input
                              placeholder="e.g. Size"
                              value={v.name}
                              onChange={(e) => {
                                const newVars = [...formData.variations];
                                newVars[idx].name = e.target.value;
                                setFormData({ ...formData, variations: newVars });
                              }}
                              className="h-11 rounded-xl min-w-0"
                            />
                          </div>
                          <div className="space-y-2 min-w-0">
                            <Label className="text-xs font-semibold uppercase tracking-wide text-gray-500">Variation options</Label>
                            <Input
                              placeholder="e.g. S, M, L, XL"
                              value={v.value}
                              onChange={(e) => {
                                const newVars = [...formData.variations];
                                newVars[idx].value = e.target.value;
                                setFormData({ ...formData, variations: newVars });
                              }}
                              className="h-11 rounded-xl min-w-0"
                            />
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              const newVars = formData.variations.filter((_, i) => i !== idx);
                              setFormData({ ...formData, variations: newVars });
                            }}
                            className="h-11 w-11 text-red-500 hover:bg-red-50 sm:self-end"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setFormData({ ...formData, variations: [...formData.variations, { name: '', value: '' }] });
                        }}
                        className="mt-2"
                      >
                        <Plus className="h-4 w-4 mr-2" /> Add Variation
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
                                  className="absolute top-1 right-1 bg-red-500/80 hover:bg-red-600 text-white p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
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
                  <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider text-right">Price</TableHead>
                  <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider text-center">Status / Stock</TableHead>
                  <TableHead className="py-4 px-6 text-xs font-semibold text-gray-500 uppercase tracking-wider text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-12">
                      <div className="flex flex-col items-center justify-center">
                        <div className="h-8 w-8 border-4 border-gray-200 border-t-black rounded-full animate-spin mb-4"></div>
                        <p className="text-gray-500 font-medium text-sm">Loading inventory...</p>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : products.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-16">
                      <div className="flex flex-col items-center justify-center text-gray-400">
                        <Box className="h-12 w-12 mb-4 opacity-20" />
                        <p className="text-gray-900 font-medium text-lg">No products found</p>
                        <p className="text-sm mt-1">Add your first product to start selling.</p>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  products.map((product) => (
                    <TableRow key={product.id} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors group">
                      <TableCell className="py-4 px-6">
                        <div className="flex items-center gap-4">
                          <div className="h-14 w-12 shrink-0 rounded-lg overflow-hidden border border-gray-100 bg-white cursor-pointer" onClick={() => window.open(getImageViewerPath(product, product.imageUrl), '_blank')}>
                            <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                          </div>
                          <div>
                            <p className="font-semibold text-gray-900 text-sm line-clamp-1">{product.name}</p>
                            <p className="text-xs text-gray-500 mt-0.5 line-clamp-1 md:hidden">{product.category}</p>
                            {!!product.variants?.length && <p className="mt-1 max-w-[260px] text-xs text-gray-500">{product.variants.map((variant) => `${variant.label || [variant.size, variant.color].filter(Boolean).join(' / ')}: ${variant.stock}`).join(' · ')}</p>}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="py-4 px-6 text-sm text-gray-500 hidden md:table-cell">{product.category}</TableCell>
                      <TableCell className="py-4 px-6 text-right font-medium text-gray-900 text-sm">₦{product.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                      <TableCell className="py-4 px-6 text-center">
                        {(product.variants?.length ? product.variants.some((variant) => variant.stock > 0) : (product.hasOwnProperty('isAvailable') ? product.isAvailable : product.stock > 0)) ? (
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
                        <div className="flex justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg bg-white border-gray-200 text-gray-600 hover:text-black shadow-sm" onClick={() => openEditDialog(product)}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg bg-white border-gray-200 text-red-500 hover:text-white hover:bg-red-500 hover:border-red-500 shadow-sm transition-colors" onClick={() => handleDelete(product.id)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </div>
        </>}
      </div>
    </div>
  );
};
