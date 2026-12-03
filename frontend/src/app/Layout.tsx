import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Cpu, LogIn, LogOut } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useConnection, useSession } from '../api/services';
import { Button, ConnBanner, ConnectionPills, LinkButton } from '../ui';
import { cn } from '../lib/utils';
import { DemoBanner } from './demo';
import { buildTabs, pathMatches, tabSiblings, visibleNav } from './nav';
import type { FeatureRoute, NavItem } from './featureTypes';

interface Props {
  nav: NavItem[];
  /** Used to hide the top-bar sign-in button where the page itself shows the "Cần đăng nhập" state. */
  routes?: FeatureRoute[];
}

/** Menu icons: 18 × 18, stroke 1.75, in a fixed-width box so every label starts at the same x. */
export function NavIcon({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cn('nav-icon inline-flex w-5 shrink-0 items-center justify-center', className)} aria-hidden="true">
      <Icon size={18} strokeWidth={1.75} />
    </span>
  );
}

export function Layout({ nav: allItems, routes = [] }: Props) {
  const connection = useConnection();
  const { user, signedIn, session } = useSession();
  const { pathname } = useLocation();

  const nav = visibleNav(allItems, user);
  const tabs = buildTabs(nav, pathname);
  const siblings = tabSiblings(nav, pathname);
  const locked = !signedIn && routes.some(route => route.requiresLogin && pathMatches(pathname, route.path));
  const showSignIn = !signedIn && !locked && !pathMatches(pathname, '/dang-nhap');

  return (
    <div className="shell flex min-h-dvh flex-col">
      <header className="topbar sticky top-0 z-30 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 md:h-[var(--topbar-h)] md:flex-nowrap md:px-6 md:py-0">
          <Link to="/" className="order-1 flex min-h-11 min-w-0 items-center gap-2 text-foreground no-underline md:min-h-9">
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
              <Cpu size={18} strokeWidth={1.75} />
            </span>
            <h1 className="brand truncate text-base font-semibold">AIoT Smart Room</h1>
          </Link>
          <ConnectionPills connection={connection} className="order-3 w-full md:order-2 md:ml-auto md:w-auto" />
          <div className="account order-2 ml-auto flex min-w-0 items-center gap-2 md:order-3 md:ml-2">
            {signedIn ? (
              <>
                <span className="account-name max-w-[14ch] truncate text-sm text-muted-foreground">{user?.displayName || user?.username}</span>
                <Button size="sm" data-testid="logout" onClick={() => { void session.logout(); }}>
                  <LogOut aria-hidden="true" />Đăng xuất
                </Button>
              </>
            ) : showSignIn ? (
              <LinkButton to="/dang-nhap" size="sm" data-testid="topbar-login"><LogIn aria-hidden="true" />Đăng nhập</LinkButton>
            ) : null}
          </div>
        </div>
      </header>
      <div className="body flex min-w-0 flex-1">
        <aside className="hidden w-60 shrink-0 border-r bg-sidebar md:block">
          <nav className="sidebar sticky top-[var(--topbar-h)] p-3" aria-label="Điều hướng chính">
            <ul className="grid gap-0.5">
              {nav.map(item => (
                <li key={item.path}>
                  <NavLink to={item.path} end={item.path === '/'}
                    className="flex h-9 items-center gap-3 rounded-md px-3 text-sm font-medium text-muted-foreground no-underline transition-colors hover:bg-muted hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground">
                    <NavIcon icon={item.icon} />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Banners take only the height of their text; 0, 1 or 2 of them never push <main> down further. */}
          <div className="banner-stack flex flex-col gap-1.5 px-4 pt-2 empty:hidden md:px-6 md:pt-4">
            <ConnBanner />
            <DemoBanner />
          </div>
          <main className="content min-w-0 flex-1 px-4 pt-4 pb-[calc(var(--tabbar-h)+16px+env(safe-area-inset-bottom))] md:px-6 md:pt-6 md:pb-8" id="main">
            <div className="mx-auto w-full max-w-6xl">
              {siblings.length > 1 && (
                <nav className="subnav md:hidden" aria-label="Các mục trong tab">
                  {siblings.map(item => <NavLink key={item.path} to={item.path} end={item.path === '/'}>{item.label}</NavLink>)}
                </nav>
              )}
              <Outlet />
            </div>
          </main>
        </div>
      </div>
      <nav className="tabbar fixed inset-x-0 bottom-0 z-30 flex border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" aria-label="Thanh tab">
        {tabs.map(tab => (
          <Link key={tab.tab} to={tab.to} aria-current={tab.active ? 'page' : undefined}
            className="flex min-h-[var(--tabbar-h)] min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground no-underline aria-[current=page]:text-accent-foreground">
            <NavIcon icon={tab.icon} />
            <span className="truncate">{tab.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
