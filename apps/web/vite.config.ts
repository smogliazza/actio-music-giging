// SPDX-License-Identifier: Apache-2.0
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const api = process.env.API_PROXY ?? 'http://127.0.0.1:8080';
const proxy = { '/api': { target: api, ws: true, changeOrigin: false } };

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Precaches the app shell so that a reload works offline (ADR-0004).
    VitePWA({
      registerType: 'prompt',
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        navigateFallbackDenylist: [/^\/api\//, /^\/third-party-notices\.txt$/],
      },
      manifest: {
        name: 'Musical Sketch',
        short_name: 'Sketch',
        description: 'Sketch, rehearse and follow musical arrangements.',
        theme_color: '#1b2430',
        background_color: '#eef1f4',
        display: 'standalone',
        icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
    }),
  ],
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy },
});
