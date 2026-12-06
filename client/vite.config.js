import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      'libsodium-wrappers-sumo': path.resolve(projectRoot, 'node_modules/libsodium-wrappers-sumo/dist/modules-sumo/libsodium-wrappers.js')
    }
  },
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': 'http://localhost:4000'
    }
  }
});
