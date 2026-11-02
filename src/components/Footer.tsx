import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import {
  Instagram,
  Twitter,
  Facebook,
  Mail,
  Phone,
  MessageCircle,
  MapPin,
  ShoppingBag
} from 'lucide-react';

export function Footer() {
  const { canAccessAdmin } = useAuth();

  return (
    <footer className="bg-white border-t border-gray-100 pt-16 pb-8 mt-12 w-full">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-12 mb-12">

          {/* Brand & About */}
          <div className="col-span-1 md:col-span-1">
            <Link to="/" className="flex items-center gap-3 mb-4 group">
              <div className="h-14 w-14 overflow-hidden rounded-2xl bg-gray-50 flex items-center justify-center border border-gray-100/50 group-hover:border-gray-200 transition-colors">
                <img 
                  src="https://i.postimg.cc/P5qfGq1R/Lamlad-Logo.png"
                  alt="Logo" 
                  className="h-full w-full object-cover scale-[] object-[center_10%] transform transition-transform group-hover:scale-[2.4]"
                />
              </div>
                <span className="font-bold text-xl tracking-tight group-hover:text-black transition-colors">Lamlad Store</span>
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
                <Link to="/shop" className="text-sm text-gray-500 hover:text-black transition-colors">Shop Collection</Link>
              </li>
              {canAccessAdmin && (
                <li>
                  <Link to="/admin" className="text-sm text-gray-500 hover:text-black transition-colors">Admin Dashboard</Link>
                </li>
              )}
            </ul>
          </div>

          {/* Contact Information */}
          <div>
            <h3 className="font-semibold text-gray-900 mb-4 uppercase text-xs tracking-wider">Contact Us</h3>
            <ul className="space-y-4">
              <li className="flex items-start gap-3 text-sm text-gray-500">
                <Mail className="h-4 w-4 mt-0.5 shrink-0" />
                <span>
                  <a href="mailto:lamladstore7@gmail.com" className="hover:text-black transition-colors">
                    lamladstore7@gmail.com
                  </a>
                </span>
              </li>
              <li className="flex items-start gap-3 text-sm text-gray-500">
                <Phone className="h-4 w-4 mt-0.5 shrink-0" />
                <span>
                  <a href="tel:+2349032353376" className="hover:text-black transition-colors">
                    0903 235 3376
                  </a>
                  <span className="block text-xs text-gray-400">Calling</span>
                </span>
              </li>
              <li className="flex items-start gap-3 text-sm text-gray-500">
                <MessageCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>
                  <a href="https://wa.me/2347088796924" target="_blank" rel="noopener noreferrer" className="hover:text-black transition-colors">
                    0708 879 6924
                  </a>
                  <span className="block text-xs text-gray-400">WhatsApp</span>
                </span>
              </li>
              <li className="flex items-start gap-3 text-sm text-gray-500">
                <MapPin className="h-4 w-4 mt-0.5 shrink-0" />
                <span>
                  {/* INSTRUCTION FOR USER: Change this to your real address */}
                  3 Story building, Shop 5 & 6 Ground Floor, Adjacent to Naomi Hospital, Oke-Paadi, Ogunpa Market Ibadan, Nigeria.
                  
                </span>
              </li>
            </ul>
          </div>

          {/* Social Media Links */}
          <div>
            <h3 className="font-semibold text-gray-900 mb-4 uppercase text-xs tracking-wider">Follow Us</h3>
            <p className="text-sm text-gray-500 mb-4">Stay updated with our latest collections.</p>
            <div className="flex items-center gap-4">
              {/* 
                INSTRUCTION FOR USER: 
                To change social links to your REAL profiles, replace the "href" value string "#" with your actual profile URL!
                Example: href="https://instagram.com/yourbrand" 
              */}
              <a
                href="https://www.instagram.com/opnexstyle../"
                target="_blank"
                rel="noopener noreferrer"
                className="bg-gray-50 p-2.5 rounded-full text-gray-600 hover:bg-black hover:text-white transition-all transform hover:scale-110"
                aria-label="Instagram"
              >
                <Instagram className="h-4 w-4" />
              </a>
              <a
                href="https://www.tiktok.com/@opnextstyle..?is_from_webapp=1&sender_device=pc"
                target="_blank"
                rel="noopener noreferrer"
                className="bg-gray-50 p-2.5 rounded-full text-gray-600 hover:bg-black hover:text-white transition-all transform hover:scale-110"
                aria-label="TikTok"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.16-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72V12.7c-2.31-.76-4.96.22-5.95 2.51-.55 1.25-.41 2.81.33 3.95 1.05 1.53 3.19 1.93 4.88 1.05 1.34-.69 2.1-2.15 2.14-3.66.07-5.46.04-10.92.04-16.38h3.75z" />
                </svg>
              </a>

            </div>
          </div>
        </div>

        <div className="pt-8 border-t border-gray-100 flex flex-col md:flex-row justify-between items-center gap-4">
          <p className="text-xs text-gray-400">
             &copy; {new Date().getFullYear()} Lamlad Store. All rights reserved.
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
