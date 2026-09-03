import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import solid from 'eslint-plugin-solid/configs/typescript';
import compat from 'eslint-plugin-compat';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  {
    // Generated / build artifacts. sw.ts is linted via its own worker config later (Phase 6).
    ignores: [
      'dist',
      'dev-dist',
      'node_modules',
      // Playwright MCP browser-session artifacts (already gitignored).
      '.playwright-mcp',
      'design',
      'scripts',
      // Edge Functions are Deno, not part of the app tsconfig — linted by their own toolchain.
      'supabase/functions',
      'src/routeTree.gen.ts',
      'src/lib/supabase/types.gen.ts',
      'src/pwa/sw.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: {
        ...globals.browser,
      },
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    ...solid,
  },
  // `throw redirect(...)` is the canonical TanStack Router control-flow for guards;
  // redirect() returns a tagged object, not an Error — so only-throw-error misfires.
  {
    files: ['src/routes/**/*.{ts,tsx}', 'src/lib/auth/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/only-throw-error': 'off',
    },
  },
  // eslint-plugin-compat: errors on Web APIs unsupported by `browserslist`.
  // The #available discipline — gate the API in capabilities.ts, then allowlist
  // it in `settings.polyfills` below to assert the unavailable case is handled.
  compat.configs['flat/recommended'],
  {
    settings: {
      // The #available discipline: each entry asserts the API is reached through a
      // runtime guard (capabilities.ts or a local feature-detect) with a fallback.
      polyfills: [
        'document.startViewTransition',
        'window.beforeinstallprompt',
        'BeforeInstallPromptEvent',
        'navigator.clipboard',
        'navigator.clipboard.writeText',
        'navigator.share',
        'navigator.vibrate',
        // Geolocation — behind can.geolocation() + getCurrentCoords(), which
        // resolves null on refusal/timeout so manual entry always works.
        'navigator.geolocation',
        'navigator.geolocation.getCurrentPosition',
        'navigator.setAppBadge',
        'navigator.clearAppBadge',
        // Web Push (P8) — all reached behind can.webPush()/can.pushBadge() guards.
        'Notification',
        'Notification.requestPermission',
        'PushManager',
        'navigator.serviceWorker',
        'ServiceWorkerRegistration.prototype.pushManager',
        'PushManager.prototype.subscribe',
        'PushManager.prototype.getSubscription',
        'PushSubscription.prototype.unsubscribe',
        // Hard refresh (pull-to-refresh stage 2) — all behind can.serviceWorker() /
        // can.cacheStorage() in src/lib/pwa/hardRefresh.ts, falling back to a plain
        // reload. Listed as the standing assertion even where the current
        // browserslist data doesn't flag them.
        'caches',
        'CacheStorage',
        'CacheStorage.prototype.keys',
        'CacheStorage.prototype.delete',
        'navigator.serviceWorker.getRegistration',
        'ServiceWorkerRegistration.prototype.update',
        'ServiceWorker.prototype.postMessage',
      ],
    },
  },
  // Node-context config files.
  {
    files: ['vite.config.ts', 'eslint.config.ts', 'prettier.config.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
  // Plain JS files (if any) aren't in a tsconfig — skip type-aware rules for them.
  {
    ...tseslint.configs.disableTypeChecked,
    files: ['**/*.{js,mjs,cjs}'],
  },
  // Disable formatting rules that conflict with Prettier — keep last.
  prettier,
);
