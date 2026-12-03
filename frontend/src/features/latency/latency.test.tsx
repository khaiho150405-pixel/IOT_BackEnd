import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useDevices } from '../../api/services';
import { device, jsonResponse, setup } from '../control/test-utils';
import { LatencyPanel } from './LatencyPanel';
import { MIN_EVENTS, formatMs, percentile, summarize } from './stats';

describe('stats', () => {
  it('nearest-rank percentiles, ready after 30 events', () => {
    const values = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
    expect(percentile(values, 50)).toBe(100);
    expect(percentile(values, 95)).toBe(190);
    expect(percentile([], 95)).toBeNull();
    const events = values.map(ms => ({ kind: 'sample' as const, ms }));
    expect(summarize(events).ready).toBe(false);
    expect(summarize([...events, ...events]).ready).toBe(MIN_EVENTS <= 40);
    expect(formatMs(1234)).toBe('1,23 s');
    expect(formatMs(87.4)).toBe('87 ms');
  });
});

function LivePanel() {
  const { primary } = useDevices();
  return primary ? <LatencyPanel device={primary} /> : null;
}

describe('LatencyPanel', () => {
  it('counts each newly painted sample or LED ACK, skipping the first value seen', async () => {
    const ui = setup();
    ui.renderUi(<LivePanel />);
    expect(screen.getByTestId('latency-count')).toHaveAttribute('data-count', '0');
    const stamp = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        ui.setLive({ devices: [device({ sensor: { temperature: 27, humidity: 60, receivedAt: stamp(200), stale: false }, ledAckAt: i ? stamp(100) : null })] });
      });
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    // samples: initial (skipped), then 3 new; acks: null then 2 new stamps.
    await waitFor(() => expect(screen.getByTestId('latency-count')).toHaveAttribute('data-count', '5'));
    expect(screen.getByTestId('latency-verdict')).toHaveTextContent(`Cần ít nhất ${MIN_EVENTS} sự kiện`);
  });

  it('times LED commands until the ACK and counts ACK timeouts separately', async () => {
    let n = 0;
    const ui = setup({
      fetch: () => (++n % 3 === 0 ? jsonResponse(504, { statusCode: 504, code: 'ACK_TIMEOUT', message: 'chưa xác nhận' }) : jsonResponse(201, { ledEnabled: true })),
    });
    ui.renderUi(<LivePanel />);
    await userEvent.setup().click(screen.getByTestId('latency-run'));
    await waitFor(() => expect(screen.getByTestId('latency-run')).toBeEnabled());
    expect(screen.getByTestId('latency-commands')).toHaveTextContent('7');
    expect(screen.getByTestId('latency-timeouts')).toHaveTextContent('3');
    const bodies = ui.calls.filter(call => call.path.endsWith('/led')).map(call => JSON.parse(String(call.init.body)).enabled);
    expect(bodies.slice(0, 3)).toEqual([true, false, true]);
  });
});
