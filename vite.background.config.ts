import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_');
  const apiBaseUrl = env.VITE_API_BASE_URL || 'http://127.0.0.1:8787';

  return {
    publicDir: false,
    define: {
      'process.env.NODE_ENV': JSON.stringify(mode === 'development' ? 'development' : 'production'),
      __WEBINTENTOS_API_BASE_URL__: JSON.stringify(apiBaseUrl),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: mode === 'development',
      lib: {
        entry: resolve(import.meta.dirname, 'src/background/serviceWorker.ts'),
        name: 'WebIntentOSBackground',
        formats: ['es'],
        fileName: () => 'background.js',
      },
    },
  };
});
