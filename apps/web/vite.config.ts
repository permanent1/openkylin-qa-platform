import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('../../', import.meta.url)), '');
  const proxy = { '/api/v1': { target: `http://127.0.0.1:${env.API_PORT || 4300}`, changeOrigin: false } };
  return {
    base: env.VITE_BASE_PATH || '/',
    plugins: [react(), tailwindcss()],
    server: { host: '127.0.0.1', port: 5175, strictPort: true, proxy },
    preview: { host: '127.0.0.1', proxy },
  };
});
