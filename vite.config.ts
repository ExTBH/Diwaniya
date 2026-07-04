import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import browserslistToEsbuild from 'browserslist-to-esbuild';

export default defineConfig(({ command }) => ({
  resolve: {
    alias: {
      '~': fileURLToPath(new URL('./src', import.meta.url)),
      // DEV ONLY: lucide-solid's package `solid` export condition (added to Vite's
      // resolve.conditions by vite-plugin-solid) points at raw per-icon `.jsx`
      // source. In dev that makes every `import { X } from 'lucide-solid'` pull the
      // barrel → ~1700 separate icon module requests. Point the bare specifier at
      // the prebuilt ESM barrel instead (plain .mjs, esbuild-optimizable) and let
      // optimizeDeps pre-bundle it into ONE dep. The production build keeps the
      // source path (it tree-shakes to tiny per-feature chunks), so override only
      // during `serve`.
      ...(command === 'serve'
        ? {
            'lucide-solid': fileURLToPath(
              new URL('./node_modules/lucide-solid/dist/esm/lucide-solid.mjs', import.meta.url),
            ),
          }
        : {}),
    },
  },
  // Pre-bundle the lucide ESM barrel so its 1700 icon modules collapse into a
  // single optimized dependency in dev (see the resolve alias above).
  optimizeDeps: {
    include: ['lucide-solid'],
  },
  // JS/CSS syntax targeting is derived from `browserslist` in package.json —
  // never hand-gated. Runtime Web-API gating lives in src/lib/capabilities.ts.
  build: {
    target: browserslistToEsbuild(),
  },
  plugins: [
    // Router plugin must run before the Solid plugin.
    tanstackRouter({ target: 'solid', autoCodeSplitting: true }),
    solid(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,woff,woff2,svg,png,ico,webmanifest}'],
      },
      manifest: {
        id: '/',
        name: 'الديوانية',
        short_name: 'الديوانية',
        description: 'إدارة صندوق الديوانية الشهري — الدفعات والمصاريف والمناسبات',
        lang: 'ar',
        dir: 'rtl',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#1a0d0a',
        theme_color: '#6e1f2a',
        icons: [
          { src: '/icons/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      // The service worker is a PRODUCTION concern only. Enabling it in dev caches
      // dev assets and serves stale code to an installed PWA (you stop seeing your
      // changes). Keep it off in dev; entry-client unregisters any stale dev SW.
      devOptions: {
        enabled: false,
        type: 'module',
        navigateFallback: 'index.html',
      },
    }),
  ],
}));
