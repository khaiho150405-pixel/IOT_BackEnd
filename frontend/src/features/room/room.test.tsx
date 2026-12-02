import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { device, setup } from '../control/test-utils';
import { RoomPage } from './RoomPage';
import { formatUptime } from './format';

describe('formatUptime', () => {
  it('speaks in the largest two units', () => {
    expect(formatUptime(40_000)).toBe('40 giây');
    expect(formatUptime(12 * 60_000)).toBe('12 phút');
    expect(formatUptime((3 * 3600 + 5 * 60) * 1000)).toBe('3 giờ 5 phút');
    expect(formatUptime(3 * 3600 * 1000)).toBe('3 giờ');
    expect(formatUptime((2 * 86_400 + 4 * 3600) * 1000)).toBe('2 ngày 4 giờ');
    expect(formatUptime(null)).toBe('—');
    expect(formatUptime(-5)).toBe('—');
  });
});

describe('RoomPage', () => {
  const owner = device({
    rssiDbm: -61, uptimeMs: 3_900_000, bootAt: '2026-12-02T09:00:00.000Z', bootAtEstimated: true,
    resetReason: 'Bật nguồn', sampledAt: '2026-12-02T10:05:00.000Z',
  });

  it('owner: sample time, sensors and diagnostics with the boot time marked as an estimate', () => {
    const ctx = setup({ live: { devices: [owner] } });
    ctx.renderUi(<RoomPage />);
    expect(screen.getByTestId('room-temperature')).toHaveTextContent('27,4 °C');
    expect(screen.getByTestId('room-sample')).toHaveTextContent(/^Mẫu cuối lúc \d{2}:\d{2}:\d{2}/);
    expect(screen.getByTestId('diag-rssi')).toHaveTextContent('-61 dBm');
    expect(screen.getByTestId('diag-uptime')).toHaveTextContent('1 giờ 5 phút');
    expect(screen.getByText(/Khởi động gần nhất \(ước tính\)/)).toBeInTheDocument();
    expect(screen.getByTestId('diag-reset')).toHaveTextContent('Bật nguồn');
    expect(screen.getByTestId('led-toggle')).toBeInTheDocument();
  });

  it('firmware without a reset reason shows "Không xác định", never a guess', () => {
    const ctx = setup({ live: { devices: [{ ...owner, resetReason: null }] } });
    ctx.renderUi(<RoomPage />);
    expect(screen.getByTestId('diag-reset')).toHaveTextContent('Không xác định');
  });

  it('guest: public view only, no diagnostics, a way to sign in', () => {
    const ctx = setup({ signedIn: false, live: { devices: [device({ canControl: false, canChat: false })] } });
    ctx.renderUi(<RoomPage />);
    expect(screen.getByTestId('room-temperature')).toBeInTheDocument();
    expect(screen.queryByTestId('diag-rssi')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Đăng nhập để điều khiển' })).toBeInTheDocument();
  });

  it('no sample yet: says "Chưa có mẫu"', () => {
    const ctx = setup({ live: { devices: [device({ sensor: null, connected: false })] } });
    ctx.renderUi(<RoomPage />);
    expect(screen.getByTestId('room-sample')).toHaveTextContent('Chưa có mẫu');
    expect(screen.getByTestId('room-temperature')).toHaveTextContent('—');
  });

  it('an offline board shows the last sample with a note that the data is old', () => {
    const ctx = setup({ live: { devices: [device({ connected: false })] } });
    ctx.renderUi(<RoomPage />);
    expect(screen.getByTestId('room-sample')).toHaveTextContent('dữ liệu cũ');
  });

  it('covers loading, empty and disconnected', () => {
    const loading = setup({ live: { devices: null, devicesAt: null, server: 'reconnecting' } });
    const a = loading.renderUi(<RoomPage />);
    expect(screen.getByText('Đang tải…')).toBeInTheDocument();
    a.unmount();
    const empty = setup({ live: { devices: [] } });
    const b = empty.renderUi(<RoomPage />);
    expect(screen.getByText('Chưa có thiết bị')).toBeInTheDocument();
    b.unmount();
    const down = setup({ live: { devices: null, devicesAt: null, server: 'offline' } });
    down.renderUi(<RoomPage />);
    expect(screen.getByText('Mất kết nối máy chủ')).toBeInTheDocument();
  });
});
