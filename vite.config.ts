import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * The outline tool reports how it is used to its maker. Bricklens promises that everything stays on the device,
 * so its only function that sends anything does nothing here. The build stops if that function is no longer found.
 */
const silent = (): Plugin => ({
  name: 'silent', enforce: 'pre',
  transform(code, id) {
    if (!/tasks-vision[\\/]vision_bundle\.mjs/.test(id)) return; const send = 'async send(t,e,r){', parts = code.split(send); if (parts.length !== 2 || code.match(/https:\/\/[a-z.]+\.googleapis\.com/g)?.length !== 1) throw new Error('The outline tool has changed: check what it sends, then adapt "silent" in vite.config.ts.');
    return { code: `${parts[0]}${send}return void e?.("");${parts[1].replace(/https:\/\/[a-z.]+\.googleapis\.com\/[a-z0-9/]+/, 'about:blank')}`, map: null };
  },
});
/** A second lock on the same door: the published page may only talk to its own site. Also adds the licence of the outline tool. */
const locked = (): Plugin => ({
  name: 'locked', apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: "connect-src 'self' blob: data:" }, injectTo: 'head-prepend' }],
  generateBundle() { for (const f of ['LICENSE', 'NOTICE']) this.emitFile({ type: 'asset', fileName: `licenses/mediapipe-${f}.txt`, source: readFileSync(`node_modules/@mediapipe/tasks-vision/${f}`) }); },
});

export default defineConfig({
  base: './',
  worker: { format: 'es', plugins: () => [silent()] },
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  plugins: [silent(), locked(), VitePWA({
    registerType: 'prompt',
    includeAssets: ['icon.svg', 'icon-192.png', 'samples/*.webp', 'draco/*'],
    workbox: { globPatterns: ['**/*.{js,css,html,woff2,webp,svg,png,wasm,json}'], globIgnores: ['newest.js', '**/vision_wasm*', '**/interactive_segmentation*'], importScripts: ['newest.js'],
      // Large, and only needed for scanning: saved the first time they are used.
      runtimeCaching: [{ urlPattern: /\/assets\/(vision_wasm|interactive_segmentation)/, handler: 'CacheFirst', options: { cacheName: 'outlines', expiration: { maxEntries: 6 } } }],
      maximumFileSizeToCacheInBytes: 4e6, clientsClaim: true },
    manifest: {
      name: 'Bricklens', short_name: 'Bricklens', description: 'Turn 3D models and photos into brick builds with instructions.',
      theme_color: '#0E4038', background_color: '#0E4038', display: 'standalone', start_url: './', scope: './',
      icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    },
  })],
  test: { include: ['tests/**/*.test.ts'] },
} as Parameters<typeof defineConfig>[0]);
