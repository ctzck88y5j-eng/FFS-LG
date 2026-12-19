import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Compatível com Safari/iPhone mais antigos (iOS 14+)
  build: { target: ['es2019', 'safari14'] },
  server: { port: 5173, allowedHosts: ['.app.github.dev'], proxy: { '/api': 'http://127.0.0.1:3000' } },
});
