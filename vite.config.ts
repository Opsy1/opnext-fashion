import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss()],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    build: {
      sourcemap: false,
      minify: 'esbuild',
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/src/contexts/')) return 'app-contexts';
            if (id.endsWith('/src/lib/firebase.ts')) return 'firebase-app';
            if (!id.includes('node_modules')) return;
            if (id.includes('/@firebase/auth/')) return 'firebase-auth';
            if (id.includes('/@firebase/firestore/')) return 'firebase-firestore';
            if (id.includes('/@firebase/storage/')) return 'firebase-storage';
            if (id.includes('/@firebase/functions/')) return 'firebase-functions';
            if (id.includes('/firebase/')) return 'firebase-core';
            if (id.includes('/lucide-react/')) return 'icons';
            if (id.includes('/motion/')) return 'motion';
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
