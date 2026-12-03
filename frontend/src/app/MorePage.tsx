import { Link } from 'react-router-dom';
import { useSession } from '../api/services';
import { LinkButton } from '../ui';
import type { NavItem } from './featureTypes';
import { NavIcon } from './Layout';
import { visibleNav } from './nav';

/** Phone tab "Thêm": everything that does not have its own tab, plus the account. */
export function MorePage({ nav }: { nav: NavItem[] }) {
  const { user, signedIn } = useSession();
  const items = visibleNav(nav, user).filter(item => item.tab === 'more');
  return (
    <div className="stack">
      <h2>Thêm</h2>
      <section className="card" aria-labelledby="more-account">
        <h2 id="more-account">Tài khoản</h2>
        {signedIn ? (
          <p>Đang đăng nhập: <strong>{user?.displayName || user?.username}</strong></p>
        ) : (
          <div className="stack">
            <p>Bạn đang xem ở chế độ khách.</p>
            <LinkButton to="/dang-nhap?next=/them" variant="primary">Đăng nhập để điều khiển</LinkButton>
          </div>
        )}
      </section>
      {items.length > 0 && (
        <section className="card" aria-labelledby="more-items">
          <h2 id="more-items">Tính năng</h2>
          <ul className="list">
            {items.map(item => (
              <li key={item.path}>
                <Link to={item.path}><NavIcon icon={item.icon} className="text-muted-foreground" />{item.label}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
