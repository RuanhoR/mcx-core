import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: Number(process.env.JSONUI_DEV_PORT ?? 5173),
    proxy: {
      '/api': {
        target: process.env.JSONUI_PREVIEW_ORIGIN ?? 'http://127.0.0.1:5174',
        changeOrigin: true,
      },
      '/events': {
        target: process.env.JSONUI_PREVIEW_ORIGIN ?? 'http://127.0.0.1:5174',
        changeOrigin: true,
      },
      '/texture': {
        target: process.env.JSONUI_PREVIEW_ORIGIN ?? 'http://127.0.0.1:5174',
        changeOrigin: true,
      },
      '/screenshot': {
        target: process.env.JSONUI_PREVIEW_ORIGIN ?? 'http://127.0.0.1:5174',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: fileURLToPath(new URL('../dist/frontend', import.meta.url)),
    emptyOutDir: true,
    modulePreload: false,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: (asset) => {
          const name = asset.names[0] ?? 'asset';
          return name.endsWith('.css')
            ? 'assets/style-[hash].css'
            : `assets/${name}-[hash]`;
        },
      },
    },
  },
});
