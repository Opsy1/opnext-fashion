import React, { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useNavigate } from 'react-router-dom';

export const ShortImageRedirect: React.FC = () => {
  const { shortId } = useParams<{ shortId: string }>();
  const navigate = useNavigate();

  useEffect(() => {
    // Map shortId back to actual Firebase URL
    // NOTE: This implementation uses localStorage which has limitations:
    // - Data is lost when user clears browser data
    // - Not shared between tabs/windows in some cases
    // - Size limitations (5MB)
    // For production, consider using a backend service or database
    
    try {
      // Try to get the mapping from localStorage (where we might have stored it during cart creation)
      const imageMapString = localStorage.getItem('imageShortMap');
      const imageMap = imageMapString ? JSON.parse(imageMapString) : {};
      const firebaseUrl = imageMap[shortId];
      
      if (firebaseUrl) {
        window.location.href = firebaseUrl;
      } else {
        // If not found, redirect to home or show error
        navigate('/', { replace: true });
      }
    } catch (error) {
      // Handle JSON parsing errors or other issues
      console.error('Error redirecting short image URL:', error);
      navigate('/', { replace: true });
    }
  }, [shortId, navigate]);

  return null; // This component doesn't render anything, it just redirects
};

export default ShortImageRedirect;