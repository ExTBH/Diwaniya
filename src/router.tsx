import { createRouter } from '@tanstack/solid-router';
import { routeTree } from './routeTree.gen';
import { BrandLoader, RouteError } from './components/ui';

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  scrollRestoration: true,
  // App-wide route error screen (Arabic headline + expandable real error detail)
  // instead of TanStack's English "Something went wrong! / Unknown error".
  defaultErrorComponent: RouteError,
  // Branded loading: the animated "الديوانية" wordmark shows while a route's
  // guards/lazy chunk resolve (initial load + navigations). pendingMs delays it
  // so quick transitions don't flash; pendingMinMs keeps it up long enough to
  // read once shown.
  defaultPendingComponent: () => <BrandLoader fullscreen size="lg" />,
  defaultPendingMs: 150,
  defaultPendingMinMs: 500,
});

declare module '@tanstack/solid-router' {
  interface Register {
    router: typeof router;
  }
}
