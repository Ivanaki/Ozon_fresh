import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  envPrefix: 'VITE_PUBLIC_',
  build: { outDir: 'dist/client', sourcemap: false },
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
});
