import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ServicesProvider } from '../api/services';
import type { Services } from '../api/services';
import type { LiveState } from '../api/live';
import { fakeSession } from '../api/testing';
import { ConnBanner, RECONNECT_BANNER_DELAY_MS } from './ConnBanner';

function renderBanner(server: LiveState['server']) {
  let state: LiveState = { server, devices: null, devicesAt: null, source: 'live' };
  const listeners = new Set<() => void>();
  const live = {
    getState: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    start: vi.fn(), stop: vi.fn(),
  };
  render(<ServicesProvider services={{ session: fakeSession(), http: {}, live } as unknown as Services}><ConnBanner /></ServicesProvider>);
  return (next: LiveState['server']) => act(() => { state = { ...state, server: next }; listeners.forEach(listener => listener()); });
}

describe('ConnBanner', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('waits before saying "Đang kết nối lại…" so opening the page does not flash a banner', () => {
    const setServer = renderBanner('reconnecting');
    expect(screen.queryByRole('status')).toBeNull();
    act(() => { vi.advanceTimersByTime(RECONNECT_BANNER_DELAY_MS - 50); });
    expect(screen.queryByRole('status')).toBeNull();
    setServer('online');
    act(() => { vi.advanceTimersByTime(RECONNECT_BANNER_DELAY_MS * 2); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows "Đang kết nối lại…" once reconnecting lasts the delay, and "Mất kết nối" at once', () => {
    const setServer = renderBanner('reconnecting');
    act(() => { vi.advanceTimersByTime(RECONNECT_BANNER_DELAY_MS); });
    expect(screen.getByRole('status')).toHaveTextContent('Đang kết nối lại với máy chủ…');
    setServer('offline');
    expect(screen.getByRole('status')).toHaveTextContent('Mất kết nối máy chủ');
    setServer('online');
    expect(screen.queryByRole('status')).toBeNull();
  });
});
