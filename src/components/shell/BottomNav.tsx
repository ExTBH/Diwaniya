/**
 * BottomNav — design-system `bottomNav`: 72px tall, navBg, 1.5px navBorder top edge,
 * 5 slots (home · payments · center FAB · more · profile). Active item uses the accent
 * token, inactive uses navMuted. Lucide icons at 22px, 10/700 labels. RTL: the items
 * lay out start→end (right→left) naturally via the document direction.
 *
 * Active state is derived from the router location (exact for home, prefix for the
 * section tabs). The center slot hosts the Fab, which opens the Create sheet.
 */
import { Link, useRouterState } from '@tanstack/solid-router';
import { Home, Wallet, Grid2x2, User } from 'lucide-solid';
import type { LucideIcon } from 'lucide-solid';
import type { Component } from 'solid-js';
import { For } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { Fab } from './Fab';

interface NavTab {
  to: string;
  ar: string;
  icon: LucideIcon;
  /** Exact match (home) vs prefix match (sections). */
  exact?: boolean;
}

// design-system: navigation.tabs (center "create" slot is the FAB, rendered separately).
const TABS: NavTab[] = [
  { to: '/', ar: 'البيت', icon: Home, exact: true },
  { to: '/payments', ar: 'الدفعات', icon: Wallet },
  { to: '/more', ar: 'المزيد', icon: Grid2x2 },
  { to: '/profile', ar: 'الملف', icon: User },
];

function isActive(pathname: string, to: string, exact?: boolean): boolean {
  return exact ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
}

const NavItem: Component<{ tab: NavTab; active: boolean }> = (props) => {
  return (
    <Link
      to={props.tab.to}
      class="flex h-full flex-1 flex-col items-center justify-center gap-1 transition-colors"
      style={{ color: props.active ? 'var(--accent)' : 'var(--nav-muted)' }}
      aria-current={props.active ? 'page' : undefined}
    >
      <span class="inline-flex" style={{ 'font-size': '22px' }} aria-hidden="true">
        <Dynamic component={props.tab.icon} size="1em" />
      </span>
      <span class="text-[10px] leading-none font-bold">{props.tab.ar}</span>
    </Link>
  );
};

export const BottomNav: Component = () => {
  const routerState = useRouterState();
  const pathname = (): string => routerState().location.pathname;

  return (
    <nav
      class="bg-nav-bg fixed inset-x-0 bottom-0 z-30 mx-auto flex w-full max-w-md items-stretch"
      style={{
        height: '72px',
        'border-top': '1.5px solid var(--nav-border)',
        'padding-bottom': 'env(safe-area-inset-bottom)',
      }}
      aria-label="التنقل الرئيسي"
    >
      <For each={TABS.slice(0, 2)}>
        {(tab) => <NavItem tab={tab} active={isActive(pathname(), tab.to, tab.exact)} />}
      </For>

      {/* center create slot */}
      <div class="flex flex-1 items-start justify-center">
        <Fab />
      </div>

      <For each={TABS.slice(2)}>
        {(tab) => <NavItem tab={tab} active={isActive(pathname(), tab.to, tab.exact)} />}
      </For>
    </nav>
  );
};
