import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ServicesProvider } from '../api/services';
import type { Services } from '../api/services';
import type { Http } from '../api/http';
import { fakeSession } from '../api/testing';
import { DemoBanner } from './demo';
import { LoginPage } from './LoginPage';

function renderWith(ui: React.ReactNode, mode: unknown) {
  const get = vi.fn(async (path: string) => {
    if (path !== '/api/public/mode') return { setupRequired: false };
    if (mode instanceof Error) throw mode;
    return mode;
  });
  const services = { session: fakeSession({ signedIn: false }), http: { get } as unknown as Http,
    live: { getState: () => ({ server: 'online', devices: [], devicesAt: null, source: 'live' }), subscribe: () => () => {}, start: vi.fn(), stop: vi.fn() } } as unknown as Services;
  render(<ServicesProvider services={services}><MemoryRouter>{ui}</MemoryRouter></ServicesProvider>);
  return get;
}

describe('demo mode (npm run demo)', () => {
  it('shows the banner and the demo account only when the backend says it is a demo', async () => {
    const get = renderWith(<><DemoBanner /><LoginPage /></>, { demo: true });
    expect(await screen.findByTestId('demo-banner')).toHaveTextContent('Chế độ demo: thiết bị giả lập');
    expect(screen.getByTestId('demo-account')).toHaveTextContent('demo1234');
    expect(get).toHaveBeenCalledWith('/api/public/mode', { auth: false });
  });

  it('shows nothing for the real system or an older backend', async () => {
    const get = renderWith(<><DemoBanner /><LoginPage /></>, { demo: false });
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith('/api/public/mode', { auth: false }));
    expect(screen.queryByTestId('demo-banner')).toBeNull();
    expect(screen.queryByTestId('demo-account')).toBeNull();
  });

  it('treats a failed request as not a demo', async () => {
    const get = renderWith(<DemoBanner />, new Error('404'));
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByTestId('demo-banner')).toBeNull();
  });
});
