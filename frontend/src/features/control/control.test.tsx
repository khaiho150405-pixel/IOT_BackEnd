import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ControlPanel } from './ControlPanel';
import { LedControl, lastChangeText } from './LedControl';
import { MusicControl } from './MusicControl';
import { TextCommand } from './TextCommand';
import { controlLock } from './lock';
import { deferred, device, jsonResponse, setup } from './test-utils';
import { useDevices } from '../../api/services';
import type { Connection } from '../../api/types';

function LiveLed() {
  const { primary } = useDevices();
  return primary ? <LedControl device={primary} /> : null;
}

const online: Connection = { server: 'online', device: { state: 'online', lastSampleAt: null } };

describe('controlLock: one sentence per cause', () => {
  it('is free when everything is fine', () => {
    expect(controlLock(online, device())).toBeNull();
  });

  it('gives a different text for no right, no server, reconnecting, offline, unknown, music and voice-busy', () => {
    const texts = [
      controlLock(online, device({ canControl: false })),
      controlLock({ ...online, server: 'offline' }, device()),
      controlLock({ ...online, server: 'reconnecting' }, device()),
      controlLock({ ...online, device: { state: 'offline', lastSampleAt: null } }, device()),
      controlLock({ ...online, device: { state: 'unknown', lastSampleAt: null } }, device()),
      controlLock(online, device({ playing: { playbackId: 'p', trackId: 't', title: 'T' } })),
      controlLock(online, device({ busy: true })),
    ];
    expect(texts.every(Boolean)).toBe(true);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('typed commands need the chat right, not the control right', () => {
    expect(controlLock(online, device({ canControl: false, canChat: true }), 'chat')).toBeNull();
    expect(controlLock(online, device({ canChat: false }), 'chat')).not.toBeNull();
  });
});

describe('LedControl', () => {
  it('shows "Lần đổi gần nhất" from the last LED ACK, or "Chưa có thay đổi" without one', () => {
    const now = new Date(2026, 11, 3, 14, 30, 0);
    expect(lastChangeText(null, now)).toBe('Chưa có thay đổi');
    expect(lastChangeText(undefined, now)).toBe('Chưa có thay đổi');
    expect(lastChangeText(new Date(2026, 11, 3, 14, 20, 5).toISOString(), now)).toBe('Lần đổi gần nhất: 14:20:05');
    expect(lastChangeText(new Date(2026, 11, 2, 9, 5, 0).toISOString(), now)).toBe('Lần đổi gần nhất: 09:05 02-12');
    setup().renderUi(<LedControl device={device({ ledAckAt: null })} />);
    expect(screen.getByTestId('led-changed')).toHaveTextContent('Chưa có thay đổi');
  });

  it('goes "Đang gửi" first and only then "Đã xác nhận", sending the target state with an Idempotency-Key', async () => {
    const pending = deferred();
    const ctx = setup({ fetch: () => pending.promise });
    ctx.renderUi(<LedControl device={device({ ledEnabled: false })} />);
    const toggle = screen.getByTestId('led-toggle');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(toggle);
    expect(await screen.findByTestId('cmd-state')).toHaveTextContent('Đang gửi');
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute('aria-checked', 'false'); // the lamp state changes only after the ACK
    await act(async () => { pending.release(jsonResponse(201, { ledEnabled: true })); });
    expect(await screen.findByText('Đã xác nhận')).toBeInTheDocument();
    const call = ctx.calls[0]!;
    expect(call.path).toBe('/api/devices/esp-1/led');
    expect(JSON.parse(call.init.body as string)).toEqual({ enabled: true });
    expect((call.init.headers as Record<string, string>)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a double click sends one command', async () => {
    const pending = deferred();
    const ctx = setup({ fetch: () => pending.promise });
    ctx.renderUi(<LedControl device={device()} />);
    const toggle = screen.getByTestId('led-toggle');
    await userEvent.dblClick(toggle);
    expect(ctx.calls).toHaveLength(1);
    pending.release(jsonResponse(201, {}));
  });

  it('says "busy" and "offline" with different sentences when the server refuses', async () => {
    const busy = setup({ fetch: () => jsonResponse(409, { code: 'DEVICE_BUSY', message: 'bận' }) });
    busy.renderUi(<LedControl device={device()} />);
    await userEvent.click(screen.getByTestId('led-toggle'));
    const busyText = (await screen.findByRole('alert')).textContent;
    expect(screen.getByTestId('cmd-state')).toHaveTextContent('Lỗi');
    expect(busyText).toMatch(/bận/);
    document.body.innerHTML = '';

    const offline = setup({ fetch: () => jsonResponse(404, { code: 'DEVICE_OFFLINE', message: 'off' }) });
    offline.renderUi(<LedControl device={device()} />);
    await userEvent.click(screen.getByTestId('led-toggle'));
    const offlineText = (await screen.findByRole('alert')).textContent;
    expect(offlineText).toMatch(/ngoại tuyến/);
    expect(offlineText).not.toBe(busyText);
  });

  it('a lost ACK ends as "Chưa xác nhận", looks the state up, and a late ACK in the snapshot confirms it', async () => {
    const ctx = setup({
      fetch: path => (path === '/api/devices' ? jsonResponse(200, { devices: [device({ ledEnabled: false })] })
        : jsonResponse(504, { code: 'ACK_TIMEOUT', message: 'timeout' })),
    });
    ctx.renderUi(<LiveLed />);
    await userEvent.click(screen.getByTestId('led-toggle'));
    expect(await screen.findByTestId('cmd-state')).toHaveTextContent('Chưa xác nhận');
    expect(ctx.calls.map(c => c.path)).toEqual(['/api/devices/esp-1/led', '/api/devices']); // looked up, not re-sent
    expect(screen.getByRole('alert')).toHaveTextContent(/chưa xác nhận/i);
    expect(screen.getByRole('button', { name: 'Kiểm tra lại trạng thái đèn' })).toBeInTheDocument();
    // The board's late ACK reaches the snapshot.
    act(() => ctx.setLive({ devices: [device({ ledEnabled: true })] }));
    await waitFor(() => expect(screen.getByTestId('cmd-state')).toHaveTextContent('Đã xác nhận'));
  });

  it('"Kiểm tra lại" reads the state again and confirms when it matches', async () => {
    let led = false;
    const ctx = setup({
      fetch: path => (path === '/api/devices' ? jsonResponse(200, { devices: [device({ ledEnabled: led })] })
        : jsonResponse(504, { code: 'ACK_TIMEOUT', message: 'timeout' })),
    });
    ctx.renderUi(<LedControl device={device({ ledEnabled: false })} />);
    await userEvent.click(screen.getByTestId('led-toggle'));
    await screen.findByRole('button', { name: 'Kiểm tra lại trạng thái đèn' });
    led = true;
    await userEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại trạng thái đèn' }));
    await waitFor(() => expect(screen.getByTestId('cmd-state')).toHaveTextContent('Đã xác nhận'));
  });

  it('is locked, with its own reason, when the board is offline, busy or the server is down', () => {
    const reasons: string[] = [];
    for (const [live, board] of [
      [{ server: 'offline' as const }, device()],
      [{}, device({ connected: false })],
      [{}, device({ busy: true })],
    ] as const) {
      const ctx = setup({ live: { ...live, devices: [board] } });
      const view = ctx.renderUi(<LedControl device={board} />);
      expect(screen.getByTestId('led-toggle')).toBeDisabled();
      reasons.push(screen.getByTestId('led-lock').textContent ?? '');
      view.unmount();
    }
    expect(new Set(reasons).size).toBe(3);
  });
});

describe('MusicControl', () => {
  const tracks = { tracks: [{ id: 'chuong-thu', title: 'Chuông thử' }, { id: 'nhac-nen', title: 'Nhạc nền' }], playing: null };

  it('lists the library, plays a track once and the stop button needs a playing song', async () => {
    const ctx = setup({
      fetch: (_path, init) => (init.method === 'POST' ? jsonResponse(201, { playbackId: 'p1', trackId: 'nhac-nen', title: 'Nhạc nền' })
        : jsonResponse(200, tracks)),
    });
    ctx.renderUi(<MusicControl device={device()} />);
    const track = await screen.findByTestId('track-nhac-nen');
    expect(screen.getByTestId('music-stop')).toBeDisabled();
    await userEvent.dblClick(track);
    await waitFor(() => expect(screen.getByTestId('music-state')).toHaveTextContent('Đã xác nhận'));
    const posts = ctx.calls.filter(c => c.init.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe('/api/devices/esp-1/music/play');
    expect(JSON.parse(posts[0]!.init.body as string)).toEqual({ trackId: 'nhac-nen' });
  });

  it('stops the playback that is running now and disables the other songs meanwhile', async () => {
    const playing = { playbackId: 'p9', trackId: 'nhac-nen', title: 'Nhạc nền' };
    const ctx = setup({
      fetch: (_path, init) => (init.method === 'POST' ? jsonResponse(201, { stopped: true }) : jsonResponse(200, { ...tracks, playing })),
    });
    ctx.renderUi(<MusicControl device={device({ playing, busy: true })} />);
    expect(await screen.findByTestId('music-now')).toHaveTextContent('Nhạc nền');
    expect(screen.getByTestId('track-chuong-thu')).toBeDisabled();
    await userEvent.click(screen.getByTestId('music-stop'));
    await waitFor(() => expect(screen.getByTestId('music-state')).toHaveTextContent('Đã xác nhận'));
    const post = ctx.calls.find(c => c.init.method === 'POST')!;
    expect(post.path).toBe('/api/devices/esp-1/music/stop');
    expect(JSON.parse(post.init.body as string)).toEqual({ playbackId: 'p9' });
  });

  it('shows the empty and the failed-to-load states', async () => {
    const empty = setup({ fetch: () => jsonResponse(200, { tracks: [], playing: null }) });
    const view = empty.renderUi(<MusicControl device={device()} />);
    expect(await screen.findByText('Chưa có bài nhạc')).toBeInTheDocument();
    view.unmount();
    const failing = setup({ fetch: () => jsonResponse(500, { code: 'INTERNAL', message: 'x' }) });
    failing.renderUi(<MusicControl device={device()} />);
    expect(await screen.findByText('Chưa tải được danh sách bài')).toBeInTheDocument();
  });

  it('shows the server sentence when a song is missing', async () => {
    const ctx = setup({
      fetch: (_path, init) => (init.method === 'POST' ? jsonResponse(404, { code: 'NOT_FOUND', message: 'Bài hát không có trong thư viện.' })
        : jsonResponse(200, tracks)),
    });
    ctx.renderUi(<MusicControl device={device()} />);
    await userEvent.click(await screen.findByTestId('track-chuong-thu'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bài hát không có trong thư viện.');
  });
});

describe('TextCommand', () => {
  it('sends the typed text and shows what the assistant answered', async () => {
    const ctx = setup({ fetch: () => jsonResponse(201, { transcript: 'bật đèn', reply: 'Em đã bật đèn.', language: 'vi', intent: 'led_on' }) });
    ctx.renderUi(<TextCommand device={device()} />);
    const send = screen.getByTestId('text-send');
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByTestId('text-input'), '  bật đèn ');
    await userEvent.click(send);
    const result = await screen.findByTestId('text-result');
    expect(within(result).getByText('Em đã bật đèn.')).toBeInTheDocument();
    expect(JSON.parse(ctx.calls[0]!.init.body as string)).toEqual({ text: 'bật đèn' });
    expect(screen.getByTestId('text-input')).toHaveValue('');
  });

  it('refuses more than 400 characters and shows the count', async () => {
    const ctx = setup();
    ctx.renderUi(<TextCommand device={device()} />);
    const input = screen.getByTestId('text-input');
    await userEvent.click(input);
    await userEvent.paste('a'.repeat(401));
    expect(screen.getByText('401/400 ký tự')).toBeInTheDocument();
    expect(screen.getByTestId('text-send')).toBeDisabled();
    expect(ctx.calls).toHaveLength(0);
  });

  it('keeps what was typed when the command fails, with a clear sentence', async () => {
    const ctx = setup({ fetch: () => jsonResponse(502, { code: 'TURN_FAILED', message: 'x' }) });
    ctx.renderUi(<TextCommand device={device()} />);
    await userEvent.type(screen.getByTestId('text-input'), 'xin chào');
    await userEvent.click(screen.getByTestId('text-send'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Trợ lý chưa xử lý được câu này');
    expect(screen.getByTestId('text-input')).toHaveValue('xin chào');
  });

  it('needs only the chat right and is locked while the board is offline', () => {
    const ctx = setup({ live: { devices: [device({ connected: false })] } });
    ctx.renderUi(<TextCommand device={device({ connected: false })} />);
    expect(screen.getByTestId('text-input')).toBeDisabled();
    expect(screen.getByTestId('text-lock')).toHaveTextContent('ngoại tuyến');
  });
});

describe('ControlPanel', () => {
  it('guests get the way to sign in, no controls', () => {
    const ctx = setup({ signedIn: false });
    ctx.renderUi(<ControlPanel device={device({ canControl: false, canChat: false })} />);
    expect(screen.getByRole('link', { name: 'Đăng nhập để điều khiển' })).toBeInTheDocument();
    expect(screen.queryByTestId('led-toggle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('text-input')).not.toBeInTheDocument();
  });
});
