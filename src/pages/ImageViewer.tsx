import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

export const ImageViewer: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const url = params.get('url');
    
    if (!url) {
      setError('No image URL provided');
      return;
    }

    try {
      const decodedUrl = decodeURIComponent(url);
      setImageUrl(decodedUrl);
    } catch (e) {
      setError('Invalid image URL');
    }
  }, [location.search]);

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <h2 className="text-xl text-gray-600">{error}</h2>
          <button onClick={() => navigate('/')} className="mt-4 text-blue-600">Go Home</button>
        </div>
      </div>
    );
  }

  const handleDownload = () => {
    if (imageUrl) {
      const link = document.createElement('a');
      link.href = imageUrl;
      link.download = 'product-image';
      link.click();
    }
  };

  return (
    <div className="min-h-screen bg-black flex flex-col items-center justify-center p-4">
      <div className="max-w-5xl w-full">
        <div className="flex justify-between items-center mb-4">
          <button
            onClick={() => navigate(-1)}
            className="text-white/70 hover:text-white text-sm font-medium flex items-center gap-2"
          >
            ← Back
          </button>
          <button
            onClick={handleDownload}
            className="text-white/70 hover:text-white text-sm font-medium flex items-center gap-2"
          >
            Download
          </button>
        </div>
        {imageUrl && (
          <img
            src={imageUrl}
            alt="Product"
            className="w-full h-auto max-h-[80vh] object-contain rounded-lg"
            referrerPolicy="no-referrer"
            onError={() => setError('Failed to load image')}
          />
        )}
        {!imageUrl && !error && (
          <div className="text-center text-white/50">Loading...</div>
        )}
      </div>
    </div>
  );
};
