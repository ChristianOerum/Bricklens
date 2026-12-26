import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  plugins: [VitePWA({
    registerType: 'prompt',
    includeAssets: ['icon.svg', 'icon-192.png', 'samples/*.webp', 'draco/*'],
    workbox: { globPatterns: ['**/*.{js,css,html,woff2,webp,svg,png,wasm,json}'], globIgnores: ['newest.js'], importScripts: ['newest.js'], maximumFileSizeToCacheInBytes: 4e6, clientsClaim: true },
    manifest: {
      name: 'Bricklens', short_name: 'Bricklens', description: 'Turn 3D models and photos into brick builds with instructions.',
      theme_color: '#0E4038', background_color: '#0E4038', display: 'standalone', start_url: './', scope: './',
      icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    },
  })],
  test: { include: ['tests/**/*.test.ts'] },
} as Parameters<typeof defineConfig>[0]);
