import test from 'node:test';
import assert from 'node:assert/strict';
import { DeviceDiagnostics, diagnosticsView, resetReasonLabel } from '../../src/web/device-control/diagnostics';
import type { BootEvent } from '../../src/web/device-control/diagnostics';

const T0 = Date.parse('2026-12-02T10:00:00Z');
const sample = (uptimeMs: number | null, at: number, extra: { resetReasonCode?: number | null; rssiDbm?: number | null } = {}) =>
  ({ uptimeMs, at, rssiDbm: extra.rssiDbm === undefined ? -55 : extra.rssiDbm, resetReasonCode: extra.resetReasonCode ?? null });

function tracker() {
  const diagnostics = new DeviceDiagnostics();
  const boots: BootEvent[] = [];
  diagnostics.onBoot(event => boots.push(event));
  return { diagnostics, boots };
}

test('the first sample is an estimate, not a boot', () => {
  const { diagnostics, boots } = tracker();
  assert.equal(diagnostics.observe('d', sample(60_000, T0, { resetReasonCode: 1 })), null);
  const state = diagnostics.get('d')!;
  assert.equal(state.bootAt, T0 - 60_000);
  assert.equal(state.resetReasonCode, 1);
  assert.equal(boots.length, 0);
});

test('uptime going down is a boot: boot time from the new uptime, reason from the board', () => {
  const { diagnostics, boots } = tracker();
  diagnostics.observe('d', sample(600_000, T0, { resetReasonCode: 1 }));
  const boot = diagnostics.observe('d', sample(2_000, T0 + 30_000, { resetReasonCode: 4 }));
  assert.ok(boot);
  assert.equal(boots.length, 1);
  assert.equal(boot.bootAt, T0 + 28_000);
  assert.equal(boot.resetReasonCode, 4);
  assert.equal(boot.previousUptimeMs, 600_000);
  assert.equal(diagnostics.get('d')!.bootAt, T0 + 28_000);
  assert.equal(diagnostics.get('d')!.resetReasonCode, 4);
});

test('a reconnect with uptime still increasing is not a boot and keeps the boot time', () => {
  const { diagnostics, boots } = tracker();
  diagnostics.observe('d', sample(100_000, T0, { resetReasonCode: 1 }));
  const bootAt = diagnostics.get('d')!.bootAt;
  // Wi-Fi dropped for 20 s; the board kept counting.
  assert.equal(diagnostics.observe('d', sample(122_000, T0 + 22_000, { resetReasonCode: 1 })), null);
  assert.equal(boots.length, 0);
  assert.equal(diagnostics.get('d')!.bootAt, bootAt, 'estimate does not drift with each sample');
});

test('millis() wrapping at 2^32 is not a boot', () => {
  const { diagnostics, boots } = tracker();
  const U32 = 2 ** 32;
  diagnostics.observe('d', sample(U32 - 1000, T0, { resetReasonCode: 1 }));
  const before = diagnostics.get('d')!.bootAt;
  assert.equal(diagnostics.observe('d', sample(1000, T0 + 2000)), null);
  assert.equal(boots.length, 0);
  assert.equal(diagnostics.get('d')!.bootAt, before);
  assert.equal(diagnostics.get('d')!.uptimeMs, 1000);
});

test('a reboot far from 2^32 is still a boot, even if the new uptime is small', () => {
  const { diagnostics, boots } = tracker();
  diagnostics.observe('d', sample(3_000_000_000, T0));
  assert.ok(diagnostics.observe('d', sample(1000, T0 + 2000, { resetReasonCode: 9 })));
  assert.equal(boots.length, 1);
});

test('firmware without a reset reason leaves it unknown, never guessed', () => {
  const { diagnostics } = tracker();
  diagnostics.observe('d', sample(50_000, T0));
  assert.equal(diagnostics.get('d')!.resetReasonCode, null);
  assert.equal(diagnosticsView(diagnostics.get('d')).resetReason, null);
  // A boot without a reason: the previous boot's reason is dropped, not carried over.
  diagnostics.observe('d', sample(50_000, T0 + 1000, { resetReasonCode: 3 }));
  diagnostics.observe('d', sample(1000, T0 + 5000));
  assert.equal(diagnostics.get('d')!.resetReasonCode, null);
});

test('reason 0 and unknown codes are "unknown"; real codes get a label', () => {
  assert.equal(resetReasonLabel(0), null);
  assert.equal(resetReasonLabel(99), null);
  assert.equal(resetReasonLabel(null), null);
  assert.match(resetReasonLabel(9)!, /brownout/);
  assert.match(resetReasonLabel(1)!, /nguồn/);
});

test('a backend restart is not a boot when the uptime kept growing, but a lower uptime is', () => {
  const stored = { deviceId: 'd', sampledAt: T0, uptimeMs: 300_000, rssiDbm: -60, resetReasonCode: 1, bootAt: T0 - 300_000 };
  const first = tracker();
  first.diagnostics.restore([stored]);
  assert.equal(first.diagnostics.observe('d', sample(480_000, T0 + 180_000, { resetReasonCode: 1 })), null);
  assert.equal(first.diagnostics.get('d')!.bootAt, T0 - 300_000);

  const second = tracker();
  second.diagnostics.restore([stored]);
  const boot = second.diagnostics.observe('d', sample(5_000, T0 + 60_000, { resetReasonCode: 1 }));
  assert.ok(boot, 'rebooted while the backend was down');
  assert.equal(boot.bootAt, T0 + 55_000);
});

test('devices are tracked separately and samples without uptime keep the last value', () => {
  const { diagnostics, boots } = tracker();
  diagnostics.observe('a', sample(100_000, T0));
  diagnostics.observe('b', sample(5_000, T0));
  diagnostics.observe('a', sample(null, T0 + 2000, { rssiDbm: null }));
  assert.equal(diagnostics.get('a')!.uptimeMs, 100_000);
  assert.equal(diagnostics.get('a')!.rssiDbm, -55);
  assert.equal(boots.length, 0);
});

test('the owner view marks the boot time as an estimate', () => {
  const { diagnostics } = tracker();
  diagnostics.observe('d', sample(60_000, T0, { resetReasonCode: 2, rssiDbm: -61 }));
  const view = diagnosticsView(diagnostics.get('d')) as Record<string, unknown>;
  assert.equal(view.rssiDbm, -61);
  assert.equal(view.bootAtEstimated, true);
  assert.equal(view.bootAt, new Date(T0 - 60_000).toISOString());
  assert.equal(view.sampledAt, new Date(T0).toISOString());
  assert.deepEqual(diagnosticsView(undefined), {});
});
