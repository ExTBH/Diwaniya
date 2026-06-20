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
      'design',
      'scripts',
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
  // eslint-plugin-compat: errors on Web APIs unsupported by `browserslist`.
  // The #available discipline — gate the API in capabilities.ts, then allowlist
  // it in `settings.polyfills` below to assert the unavailable case is handled.
  compat.configs['flat/recommended'],
  {
    settings: {
      polyfills: ['document.startViewTransition'],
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
