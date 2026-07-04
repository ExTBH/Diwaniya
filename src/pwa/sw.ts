/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

// --- Precache (offline shell) ---------------------------------------------
self.skipWaiting();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// --- Web Push (receive side) ----------------------------------------------
// Dispatch is server-side only (the send-push Edge Function with the VAPID key).
// Full payload handling lands in Phase 6.
self.addEventListener('push', (event) => {
  const data = event.data?.json() ?? {};
  const title = (data.title as string | undefined) ?? 'الديوانية';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body as string | undefined,
      icon: '/icons/pwa-192.png',
      badge: '/icons/pwa-192.png',
      dir: 'rtl',
      lang: 'ar',
      data: data.url ? { url: data.url } : undefined,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only open a same-origin relative path — never an attacker-controlled
  // absolute/external URL from the push payload (defense-in-depth alongside the
  // send-push function, which already restricts url to a relative path).
  const raw = (event.notification.data as { url?: string } | null)?.url;
  const url = typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
  event.waitUntil(self.clients.openWindow(url));
});
