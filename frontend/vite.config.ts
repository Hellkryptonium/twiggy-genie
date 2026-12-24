import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const api = 'http://localhost:3000';

export default defineConfig({
  plugins: [
    tanstackRouter({ target: 'react', quoteStyle: 'single', semicolons: true }),
    react(),
    tailwindcss(),
  ],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '^/(api|mcp)(/|$|\\?)': {
        target: api,
        changeOrigin: true,
        configure(proxy) {
          // Only translate our own local browser origin. Preserve foreign origins for Nest to reject.
          proxy.on('proxyReq', (outgoing, req) => {
            if (req.headers.origin === 'http://localhost:5173')
              outgoing.setHeader('origin', api);
          });
        },
      },
    },
  },
  test: { environment: 'jsdom' },
});
