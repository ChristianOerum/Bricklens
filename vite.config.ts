import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/** js-aruco2 attaches itself to a top-level `this`, which browser modules do not have: give it one. */
const arucoAsModule = () => ({
  name: 'aruco-as-module', enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!/js-aruco2\/src\/(aruco|cv)\.js(\?|$)/.test(id)) return null;
    const uses = code.includes("require('./cv')");
    return { code: `${uses ? "import cv from './cv.js';\nconst require = () => cv;\n" : ''}const lib = {};\n(function () {\n${code}\n}).call(lib);\nexport default lib;\n`, map: null };
  },
});

export default defineConfig({
  base: './',
  worker: { format: 'es', plugins: () => [arucoAsModule()] },
  optimizeDeps: { exclude: ['js-aruco2'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  plugins: [arucoAsModule(), VitePWA({
    registerType: 'autoUpdate',
    includeAssets: ['icon.svg', 'icon-192.png', 'samples/*.webp', 'draco/*'],
    workbox: { globPatterns: ['**/*.{js,css,html,woff2,webp,svg,png,wasm,json}'], maximumFileSizeToCacheInBytes: 4e6 },
    manifest: {
      name: 'Studwork', short_name: 'Studwork', description: 'Turn 3D models and photos into brick builds with instructions.',
      theme_color: '#14263B', background_color: '#DBE8F1', display: 'standalone', start_url: './', scope: './',
      icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    },
  })],
  test: { include: ['tests/**/*.test.ts'] },
} as Parameters<typeof defineConfig>[0]);
