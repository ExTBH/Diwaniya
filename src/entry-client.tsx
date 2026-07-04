import { render } from 'solid-js/web';
import { RouterProvider } from '@tanstack/solid-router';
import { router } from './router';
import { initTheme } from './lib/theme';
import './styles/app.css';

// Dev: evict any service worker + caches left over from when the dev SW was
// enabled. Without this, an installed dev PWA keeps serving the old precached
// bundle and never shows code changes. (Tree-shaken from prod — there the SW is
// the real, wanted offline cache.)
if (import.meta.env.DEV && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then((regs) => {
    for (const reg of regs) void reg.unregister();
  });
  if ('caches' in window) {
    void caches.keys().then((keys) => {
      for (const key of keys) void caches.delete(key);
    });
  }
}

// Apply the persisted / OS-preferred theme before first paint.
initTheme();

const root = document.getElementById('root');

if (root) {
  render(() => <RouterProvider router={router} />, root);
}
