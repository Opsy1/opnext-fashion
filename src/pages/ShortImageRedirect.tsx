import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { useNavigate, useParams } from 'react-router-dom';
import { db } from '../lib/firebase';
import { Product } from '../types';
import { getProductImageSources } from '../lib/utils';

export const ShortImageRedirect: React.FC = () => {
  const { productId, imageIndex } = useParams<{ productId: string; imageIndex?: string }>();
  const navigate = useNavigate();
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchSharedImage = async () => {
      if (!productId) {
        setError('Invalid image link.');
        return;
      }

      try {
        const productSnapshot = await getDoc(doc(db, 'products', productId));

        if (!productSnapshot.exists()) {
          setError('This image is no longer available.');
          return;
        }

        const product = {
          id: productSnapshot.id,
          ...productSnapshot.data(),
        } as Product;
        const images = getProductImageSources(product);
        const parsedIndex = imageIndex ? Number.parseInt(imageIndex, 10) - 1 : 0;
        const resolvedIndex = Number.isFinite(parsedIndex) && parsedIndex >= 0 ? parsedIndex : 0;
        const resolvedImageUrl = images[resolvedIndex] || images[0] || product.imageUrl;

        if (!resolvedImageUrl) {
          setError('This product does not have an image.');
          return;
        }

        setImageUrl(resolvedImageUrl);
      } catch (fetchError) {
        console.error('Error loading shared image:', fetchError);
        setError('Unable to open this image right now.');
      }
    };

    fetchSharedImage();
  }, [imageIndex, productId]);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
        <div className="text-center">
          <h2 className="text-xl text-gray-700">{error}</h2>
          <button onClick={() => navigate('/')} className="mt-4 text-blue-600">
            Go Home
          </button>
        </div>
      </div>
    );
  }

  const handleDownload = () => {
    if (!imageUrl) return;

    const link = document.createElement('a');
    link.href = imageUrl;
    link.download = 'product-image';
    link.click();
  };

  return (
    <div className="min-h-screen bg-black flex flex-col items-center justify-center p-4">
      <div className="max-w-5xl w-full">
        <div className="flex justify-between items-center mb-4">
          <button
            onClick={() => navigate(-1)}
            className="text-white/70 hover:text-white text-sm font-medium flex items-center gap-2"
          >
            Back
          </button>
          <button
            onClick={handleDownload}
            className="text-white/70 hover:text-white text-sm font-medium flex items-center gap-2"
          >
            Download
          </button>
        </div>
        {imageUrl ? (
          <img
            src={imageUrl}
            alt="Product"
            className="w-full h-auto max-h-[80vh] object-contain rounded-lg"
            referrerPolicy="no-referrer"
            onError={() => setError('Failed to load image')}
          />
        ) : (
          <div className="text-center text-white/50">Loading...</div>
        )}
      </div>
    </div>
  );
};

export default ShortImageRedirect;
