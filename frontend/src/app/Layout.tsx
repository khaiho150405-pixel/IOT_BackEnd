import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useConnection, useSession } from '../api/services';
import { Button, ConnBanner, ConnectionPills, LinkButton } from '../ui';
import { DemoBanner } from './demo';
import type { NavItem, NavTab } from './featureTypes';

interface Props {
  nav: NavItem[];
}

interface TabDefinition { tab: NavTab; label: string; icon: string }

const TABS: TabDefinition[] = [
  { tab: 'room', label: 'Phòng', icon: '⌂' },
  { tab: 'schedule', label: 'Lịch', icon: '◷' },
  { tab: 'history', label: 'Lịch sử', icon: '☰' },
  { tab: 'more', label: 'Thêm', icon: '⋯' },
];

function pathMatches(current: string, target: string): boolean {
  return target === '/' ? current === '/' : current === target || current.startsWith(`${target}/`);
}

export function Layout({ nav }: Props) {
  const connection = useConnection();
  const { user, signedIn, session } = useSession();
  const { pathname } = useLocation();

  // The four phone tabs: a tab shows when it has a screen; "Thêm" always does.
  const tabs = TABS.flatMap(definition => {
    const items = nav.filter(item => item.tab === definition.tab);
    if (definition.tab === 'more') return [{ ...definition, to: '/them', active: pathMatches(pathname, '/them') || items.some(i => pathMatches(pathname, i.path)) }];
    const first = items[0];
    return first ? [{ ...definition, to: first.path, active: items.some(i => pathMatches(pathname, i.path)) }] : [];
  });

  // Phone: a tab with several screens (Lịch sử: Hội thoại, Môi trường) lists them above the page.
  const here = nav.find(item => pathMatches(pathname, item.path));
  const siblings = here && here.tab !== 'more' ? nav.filter(item => item.tab === here.tab) : [];

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-main">
          <h1 className="brand">AIoT Smart Room</h1>
          <div className="account">
            {signedIn ? (
              <>
                <span className="account-name muted">{user?.displayName || user?.username}</span>
                <Button data-testid="logout" onClick={() => { void session.logout(); }}>Đăng xuất</Button>
              </>
            ) : (
              <LinkButton to="/dang-nhap" variant="primary">Đăng nhập</LinkButton>
            )}
          </div>
        </div>
        <ConnectionPills connection={connection} />
      </header>
      <ConnBanner />
      <DemoBanner />
      <div className="body">
        <nav className="sidebar" aria-label="Điều hướng chính">
          <ul>
            {nav.map(item => (
              <li key={item.path}>
                <NavLink to={item.path} end={item.path === '/'}>
                  <span className="nav-icon" aria-hidden="true">{item.icon}</span>
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main className="content" id="main">
          {siblings.length > 1 && (
            <nav className="subnav" aria-label="Các mục trong tab">
              {siblings.map(item => <NavLink key={item.path} to={item.path} end={item.path === '/'}>{item.label}</NavLink>)}
            </nav>
          )}
          <Outlet />
        </main>
      </div>
      <nav className="tabbar" aria-label="Thanh tab">
        {tabs.map(tab => (
          <Link key={tab.tab} to={tab.to} aria-current={tab.active ? 'page' : undefined}>
            <span className="nav-icon" aria-hidden="true">{tab.icon}</span>
            {tab.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
