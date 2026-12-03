import { Route, Routes, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { LogIn } from 'lucide-react';
import { useSession } from '../api/services';
import { LinkButton, ScreenState } from '../ui';
import { Layout } from './Layout';
import { LoginPage } from './LoginPage';
import { MorePage } from './MorePage';
import { OverviewPage } from './OverviewPage';
import { buildNav, featureRoutes, hasFeatureRoot } from './registry';
import type { FeatureRoute, NavItem } from './featureTypes';

function RequireLogin({ children }: { children: ReactNode }) {
  const { signedIn } = useSession();
  const { pathname } = useLocation();
  if (signedIn) return <>{children}</>;
  return (
    <ScreenState kind="forbidden">
      <LinkButton to={`/dang-nhap?next=${encodeURIComponent(pathname)}`} variant="primary">
        <LogIn aria-hidden="true" />Đăng nhập
      </LinkButton>
    </ScreenState>
  );
}

function NotFound() {
  return (
    <ScreenState kind="empty" title="Không tìm thấy trang" hint="Đường dẫn này không có trong ứng dụng.">
      <LinkButton to="/" variant="primary">Về trang Phòng</LinkButton>
    </ScreenState>
  );
}

interface Props {
  routes?: FeatureRoute[];
  nav?: NavItem[];
}

/** Shared router. Features add routes in their own folder (see registry.ts); nobody edits this. */
export function App({ routes = featureRoutes, nav }: Props) {
  const menu = nav ?? buildNav(undefined, routes);
  return (
    <Routes>
      <Route element={<Layout nav={menu} routes={routes} />}>
        {!hasFeatureRoot(routes) && <Route index element={<OverviewPage />} />}
        {routes.map(route => (
          <Route key={route.path} path={route.path}
            element={route.requiresLogin ? <RequireLogin>{route.element}</RequireLogin> : route.element} />
        ))}
        <Route path="/them" element={<MorePage nav={menu} />} />
        <Route path="/dang-nhap" element={<LoginPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
