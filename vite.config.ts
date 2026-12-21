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
    sourcemap: false
  }
});
