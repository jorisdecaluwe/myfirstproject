import { defineConfig } from 'vite';

const celestrak = {
  '/celestrak': {
    target: 'https://celestrak.org',
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/celestrak/, ''),
  },
};

export default defineConfig({
  server: { port: 5173, proxy: celestrak },
  preview: { port: 4173, proxy: celestrak },
});
