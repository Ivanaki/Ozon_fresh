import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import demoPorts from './shared/demo-ports.json' with { type: 'json' };

const defaultPort = process.platform === 'win32' ? demoPorts.windows : demoPorts.default;
const apiPort = process.env.PORT || defaultPort;
export default defineConfig({
  plugins: [react()],
  envPrefix: 'VITE_PUBLIC_',
  build: { outDir: 'dist/client', sourcemap: false },
  server: { proxy: { '/api': `http://127.0.0.1:${apiPort}` } },
});
