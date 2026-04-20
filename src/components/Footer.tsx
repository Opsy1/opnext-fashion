import React from 'react';
import { Link } from 'react-router-dom';
import { 
  Instagram, 
  Twitter, 
  Facebook, 
  Mail, 
  Phone, 
  MapPin, 
  ShoppingBag 
} from 'lucide-react';

export function Footer() {
  return (
    <footer className="bg-white border-t border-gray-100 pt-16 pb-8 mt-12 w-full">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-12 mb-12">
          
          {/* Brand & About */}
          <div className="col-span-1 md:col-span-1">
            <Link to="/" className="flex items-center gap-2 mb-4 group">
              <div className="bg-black text-white p-2 rounded-lg group-hover:bg-gray-800 transition-colors">
                <ShoppingBag className="h-5 w-5" />
              </div>
              <span className="font-bold text-xl tracking-tight">Opnext Fashion</span>
            </Link>
            <p className="text-gray-500 text-sm leading-relaxed mb-6">
              Curated fashion for the modern individual. We bring you the best styles, premium quality, and effortless elegance.
            </p>
          </div>

          {/* Quick Links */}
          <div>
            <h3 className="font-semibold text-gray-900 mb-4 uppercase text-xs tracking-wider">Quick Links</h3>
            <ul className="space-y-3">
              <li>
                <Link to="/" className="text-sm text-gray-500 hover:text-black transition-colors">Home</Link>
              </li>
              <li>
                <Link to="/" className="text-sm text-gray-500 hover:text-black transition-colors">Shop Collection</Link>
              </li>
              <li>
                <Link to="/admin" className="text-sm text-gray-500 hover:text-black transition-colors">Admin Dashboard</Link>
              </li>
            </ul>
          </div>

          {/* Contact Information */}
          <div>
            <h3 className="font-semibold text-gray-900 mb-4 uppercase text-xs tracking-wider">Contact Us</h3>
            <ul className="space-y-4">
              <li className="flex items-start gap-3 text-sm text-gray-500">
                <Mail className="h-4 w-4 mt-0.5 shrink-0" />
                <span>
                  {/* INSTRUCTION FOR USER: Change this email to your real contact email */}
                  <a href="mailto:hello@opnextfashion.com" className="hover:text-black transition-colors">
                    opefayemi1@gmail.com
                  </a>
                </span>
              </li>
              <li className="flex items-start gap-3 text-sm text-gray-500">
                <Phone className="h-4 w-4 mt-0.5 shrink-0" />
                <span>
                  {/* INSTRUCTION FOR USER: Change this phone number */}
                  <a href="tel:+1234567890" className="hover:text-black transition-colors">
                    +1 (234) 567-890
                  </a>
                </span>
              </li>
              <li className="flex items-start gap-3 text-sm text-gray-500">
                <MapPin className="h-4 w-4 mt-0.5 shrink-0" />
                <span>
                  {/* INSTRUCTION FOR USER: Change this to your real address */}
                  3 Storey Building Opposite<br />
                  Naomi Hospital, Ground Floor Shop 5&6,<br />
                  Oke-Paadi Ogunpa Market Ibadan. 
                </span>
              </li>
            </ul>
          </div>

          {/* Social Media Links */}
          <div>
            <h3 className="font-semibold text-gray-900 mb-4 uppercase text-xs tracking-wider">Follow Us</h3>
            <p className="text-sm text-gray-500 mb-4">Stay updated with our latest collections and news.</p>
            <div className="flex items-center gap-4">
              {/* 
                INSTRUCTION FOR USER: 
                To change social links to your REAL profiles, replace the "href" value string "#" with your actual profile URL!
                Example: href="https://instagram.com/yourbrand" 
              */}
              <a 
                href="#" 
                target="_blank" 
                rel="noopener noreferrer" 
                className="bg-gray-50 p-2.5 rounded-full text-gray-600 hover:bg-black hover:text-white transition-all transform hover:scale-110"
                aria-label="Instagram"
              >
                <Instagram className="h-4 w-4" />
              </a>
              <a 
                href="https://www.tiktok.com/@ope_fayemi?is_from_webapp=1&sender_device=pc" 
                target="_blank" 
                rel="noopener noreferrer" 
                className="bg-gray-50 p-2.5 rounded-full text-gray-600 hover:bg-black hover:text-white transition-all transform hover:scale-110"
                aria-label="TikTok"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.85 2.85 0 0 1-5.2 1.74 2.85 2.85 0 0 1 2.16-4.8 4.83 4.83 0 0 1 3.71 4.25V22h3.45v-9.31a4.83 4.83 0 0 1-3.71-6z"/>
                </svg>
              </a>
              
            </div>
          </div>
        </div>

        <div className="pt-8 border-t border-gray-100 flex flex-col md:flex-row justify-between items-center gap-4">
          <p className="text-xs text-gray-400">
            &copy; {new Date().getFullYear()} Opnext Fashion. All rights reserved.
          </p>
          <div className="flex gap-4 text-xs text-gray-400">
            <Link to="#" className="hover:text-gray-900 transition-colors">Privacy Policy</Link>
            <Link to="#" className="hover:text-gray-900 transition-colors">Terms of Service</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
