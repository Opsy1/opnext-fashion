import React from 'react';
import { motion, AnimatePresence } from 'motion/react';

export const WhatsAppCommunity = () => {
  // Replace this with the actual WhatsApp group link
  const WHATSAPP_LINK = "https://chat.whatsapp.com/HL1phG95KJhDpJZuAPtz7v";

  return (
    <AnimatePresence>
      <motion.a
        href={WHATSAPP_LINK}
        target="_blank"
        rel="noopener noreferrer"
        initial={{ opacity: 0, scale: 0.5, x: -20 }}
        animate={{ 
          opacity: 1, 
          scale: 1, 
          x: 0,
          transition: {
            type: "spring",
            stiffness: 260,
            damping: 20,
            delay: 1 // Slight delay to let the page load first
          }
        }}
        whileHover={{ 
          scale: 1.05,
          boxShadow: "0 0 20px rgba(37, 211, 102, 0.4)"
        }}
        whileTap={{ scale: 0.95 }}
        className="fixed bottom-6 left-6 z-[60] flex items-center gap-3 p-4 pl-4 pr-6 rounded-full 
                   bg-[#25D366] text-white shadow-2xl backdrop-blur-sm group
                   transition-all duration-300 ease-out border border-white/20"
        id="whatsapp-community-button"
      >
        {/* Subtle Pulse Effect */}
        <motion.span
          animate={{
            scale: [1, 1.2, 1],
            opacity: [0.5, 0, 0.5],
          }}
          transition={{
            duration: 2,
            repeat: Infinity,
            ease: "easeInOut",
          }}
          className="absolute inset-0 rounded-full bg-[#25D366] -z-10"
        />

        {/* WhatsApp Icon SVG */}
        <div className="relative flex items-center justify-center w-10 h-10">
          <svg 
            viewBox="0 0 24 24" 
            className="w-full h-full fill-current"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L0 24l6.335-1.662c1.72.94 3.659 1.437 5.634 1.437h.005c6.558 0 11.894-5.335 11.897-11.893a11.821 11.821 0 00-3.48-8.413z"/>
          </svg>
        </div>

        {/* Text Content */}
        <div className="flex flex-col">
          <span className="text-[12px] font-medium uppercase tracking-wider text-white/80 leading-none mb-0.5">
            Community
          </span>
          <span className="text-base font-bold text-white whitespace-nowrap leading-none">
            Join Now
          </span>
        </div>

        {/* Shine Overlay */}
        <div className="absolute inset-0 overflow-hidden rounded-full pointer-events-none">
          <motion.div
            animate={{
              x: ["-100%", "200%"],
            }}
            transition={{
              duration: 3,
              repeat: Infinity,
              ease: "easeInOut",
              delay: 0.5
            }}
            className="absolute inset-0 w-1/2 h-full bg-gradient-to-r from-transparent via-white/20 to-transparent skew-x-12"
          />
        </div>
      </motion.a>
    </AnimatePresence>
  );
};
