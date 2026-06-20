import { createRootRoute, Outlet } from '@tanstack/solid-router';

export const Route = createRootRoute({
  component: RootLayout,
});

function RootLayout() {
  return (
    <div class="bg-bg text-ink min-h-dvh">
      <Outlet />
    </div>
  );
}
