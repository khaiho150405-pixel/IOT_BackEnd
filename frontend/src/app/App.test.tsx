import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CalendarClock } from 'lucide-react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ServicesProvider } from '../api/services';
import type { Services } from '../api/services';
import type { LiveState } from '../api/live';
import type { Http } from '../api/http';
import { fakeSession } from '../api/testing';
import type { DeviceView } from '../api/types';
import { ToastProvider } from '../ui';
import { App } from './App';
import { buildNav } from './registry';
import type { FeatureRoute, NavItem } from './featureTypes';

const board = (patch: Partial<DeviceView> = {}): DeviceView => ({
  id: 'd1', name: 'Phòng khách', connected: true, ledEnabled: true,
  sensor: { temperature: 27.5, humidity: 61, receivedAt: new Date().toISOString(), stale: false },
  alerts: [], canControl: false, canChat: false, ...patch,
});

function renderApp(options: {
  live?: Partial<LiveState>; signedIn?: boolean; path?: string; routes?: FeatureRoute[]; nav?: NavItem[];
  login?: () => Promise<unknown>;
} = {}) {
  const session = fakeSession({ signedIn: options.signedIn });
  if (options.login) session.login = options.login as never;
  const state: LiveState = { server: 'online', devices: [board()], devicesAt: Date.now(), source: 'live', ...options.live };
  const http = { get: vi.fn(async () => ({ setupRequired: false })) } as unknown as Http;
  const live = { getState: () => state, subscribe: () => () => {}, start: vi.fn(), stop: vi.fn() };
  const services = { session, http, live } as unknown as Services;
  const routes = options.routes ?? [];
  render(
    <ServicesProvider services={services}>
      <ToastProvider>
        <MemoryRouter initialEntries={[options.path ?? '/']}>
          <App routes={routes} nav={options.nav ?? buildNav([], routes)} />
        </MemoryRouter>
      </ToastProvider>
    </ServicesProvider>,
  );
  return { session, services };
}

describe('shell', () => {
  it('shows the two connection states side by side', () => {
    renderApp({ live: { server: 'online', devices: [board({ connected: false })] } });
    expect(screen.getByTestId('conn-server')).toHaveAttribute('data-state', 'online');
    expect(screen.getByTestId('conn-device')).toHaveAttribute('data-state', 'offline');
    expect(screen.getByTestId('conn-device')).toHaveTextContent('ESP32: Ngoại tuyến');
  });

  it('shows the banner and unknown board state when the server cannot be reached', () => {
    renderApp({ live: { server: 'offline' } });
    expect(screen.getByTestId('conn-server')).toHaveAttribute('data-state', 'offline');
    expect(screen.getByTestId('conn-device')).toHaveAttribute('data-state', 'unknown');
    expect(screen.getAllByText('Mất kết nối máy chủ').length).toBeGreaterThan(0);
  });

  it('lets a guest read the public view and offers to sign in', () => {
    renderApp();
    expect(screen.getByRole('heading', { name: 'Phòng khách' })).toBeInTheDocument();
    expect(screen.getByText('27,5 °C')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Đăng nhập để điều khiển' })).toBeInTheDocument();
    expect(screen.queryByTestId('logout')).not.toBeInTheDocument();
  });

  it('shows who is signed in and a logout button instead of the sign-in link', async () => {
    const { session } = renderApp({ signedIn: true });
    expect(screen.getByText('Chủ nhà')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Đăng nhập để điều khiển' })).not.toBeInTheDocument();
    const logout = vi.spyOn(session, 'logout');
    await userEvent.click(screen.getByTestId('logout'));
    expect(logout).toHaveBeenCalled();
  });

  it('shows the loading state before the first snapshot', () => {
    renderApp({ live: { devices: null, devicesAt: null, server: 'reconnecting' } });
    expect(screen.getByText('Đang tải…')).toBeInTheDocument();
  });

  it('shows the empty state when no device is registered', () => {
    renderApp({ live: { devices: [] } });
    expect(screen.getByText('Chưa có thiết bị')).toBeInTheDocument();
  });

  it('shows the disconnected state when nothing was ever loaded and the server is down', () => {
    renderApp({ live: { devices: null, devicesAt: null, server: 'offline' } });
    expect(screen.getAllByText('Mất kết nối máy chủ').length).toBeGreaterThan(0);
    expect(screen.getByText(/Chưa có dữ liệu để hiện/)).toBeInTheDocument();
  });
});

describe('navigation', () => {
  it('lists no feature that has no screen yet: only Phòng and Thêm tabs exist', () => {
    renderApp();
    const tabs = within(screen.getByRole('navigation', { name: 'Thanh tab' })).getAllByRole('link');
    expect(tabs.map(link => link.textContent)).toEqual(['Phòng', 'Thêm']);
  });

  it('adds a tab and a sidebar entry when a feature registers one, and guards login-only routes', () => {
    const nav: NavItem[] = [{ id: 'schedules', label: 'Hẹn giờ', path: '/lich', icon: CalendarClock, tab: 'schedule', order: 10 }];
    const routes: FeatureRoute[] = [{ path: '/lich', element: <p>Màn lịch</p>, requiresLogin: true }];
    renderApp({ nav: buildNav(nav, routes), routes, path: '/lich' });
    const tabs = within(screen.getByRole('navigation', { name: 'Thanh tab' })).getAllByRole('link');
    expect(tabs.map(link => link.textContent)).toEqual(['Phòng', 'Hẹn giờ', 'Thêm']);
    expect(within(screen.getByRole('navigation', { name: 'Điều hướng chính' })).getByRole('link', { name: /Hẹn giờ/ })).toBeInTheDocument();
    expect(screen.queryByText('Màn lịch')).not.toBeInTheDocument();
    expect(screen.getByText('Cần đăng nhập')).toBeInTheDocument();
  });

  it('renders a login-only route for a signed-in account', () => {
    const routes: FeatureRoute[] = [{ path: '/lich', element: <p>Màn lịch</p>, requiresLogin: true }];
    renderApp({ routes, path: '/lich', signedIn: true });
    expect(screen.getByText('Màn lịch')).toBeInTheDocument();
  });

  it('lets a feature take over "/" from the fallback screen', () => {
    const routes: FeatureRoute[] = [{ path: '/', element: <p>Phòng của DK</p> }];
    renderApp({ routes });
    expect(screen.getByText('Phòng của DK')).toBeInTheDocument();
    expect(screen.queryByText('Kết nối')).not.toBeInTheDocument();
  });

  it('answers unknown paths with a way back', () => {
    renderApp({ path: '/khong-co' });
    expect(screen.getByText('Không tìm thấy trang')).toBeInTheDocument();
  });
});

describe('login', () => {
  it('signs in and lands on the page the user came from', async () => {
    const login = vi.fn(async () => undefined);
    const { session } = renderApp({ path: '/dang-nhap?next=/them', login });
    await userEvent.type(screen.getByLabelText('Tên đăng nhập'), 'chu');
    await userEvent.type(screen.getByLabelText('Mật khẩu'), 'matkhau');
    const user = { id: 'u1', username: 'chu', displayName: 'Chủ nhà', role: 'owner' as const, expiresAt: null };
    login.mockImplementation(async () => { session.set(user); });
    await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(login).toHaveBeenCalledWith('chu', 'matkhau');
    expect(await screen.findByRole('heading', { name: 'Thêm' })).toBeInTheDocument();
  });

  it('shows the server message and clears the password after a failed login', async () => {
    const { ApiError } = await import('../api/errors');
    renderApp({ path: '/dang-nhap', login: async () => { throw new ApiError('RATE_LIMITED', 'Đăng nhập sai quá nhiều lần.', 429); } });
    await userEvent.type(screen.getByLabelText('Tên đăng nhập'), 'chu');
    await userEvent.type(screen.getByLabelText('Mật khẩu'), 'sai');
    await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Đăng nhập sai quá nhiều lần.');
    expect(screen.getByLabelText('Mật khẩu')).toHaveValue('');
  });

  it('ignores an outside address in ?next=', async () => {
    renderApp({ path: '/dang-nhap?next=//evil.example', signedIn: true });
    expect(await screen.findByRole('heading', { name: 'Phòng' })).toBeInTheDocument();
  });
});
