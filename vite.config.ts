import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: {
    format: 'es'
  },
  optimizeDeps: {
    exclude: ['phonon-tts', 'kokoro-js', 'foliate-js']
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/dexie')) {
            return 'vendor-dexie';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }
          if (id.includes('node_modules/@zip.js/')) {
            return 'vendor-zip';
          }
          if (id.includes('/src/data/castPresets')) {
            return 'data-presets';
          }
          if (id.includes('/src/audio/')) {
            return 'engine-audio';
          }
          if (id.includes('/src/epub/') || id.includes('node_modules/foliate-js')) {
            return 'engine-epub';
          }
          return undefined;
        }
      }
    }
  }
});
