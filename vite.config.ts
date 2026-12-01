import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_');
  const apiBaseUrl = env.VITE_API_BASE_URL || 'http://127.0.0.1:8787';

  return {
    plugins: [react()],
    publicDir: 'public',
    define: {
      'process.env.NODE_ENV': JSON.stringify(mode === 'development' ? 'development' : 'production'),
      __WEBINTENTOS_API_BASE_URL__: JSON.stringify(apiBaseUrl),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: process.env.WEBINTENTOS_NO_EMPTY !== '1',
      sourcemap: mode === 'development',
      cssCodeSplit: false,
      lib: {
        entry: resolve(import.meta.dirname, 'src/content/index.tsx'),
        name: 'WebIntentOSContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
    },
  };
});
