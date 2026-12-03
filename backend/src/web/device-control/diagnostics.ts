/**
 * Diagnostics the ESP32 reports with every sensor message (uptime, RSSI, reset reason) and the
 * boot detection built on them. Pure logic, no I/O: the gateway feeds it, DeviceControlService
 * stores what it emits.
 *
 * Rules (SPEC 6, PLAN DK):
 * - uptime going down means the board rebooted, except a millis() wrap-around at 2^32 (≈ 49.7 days);
 * - a reconnect whose uptime kept increasing is NOT a boot;
 * - the boot time is only an estimate (receive time minus uptime) and stays fixed within one boot;
 * - a firmware that sends no reset reason leaves it unknown; it is never guessed from a reconnect.
 */
const U32 = 2 ** 32;
/** A wrap is only believed when the old uptime was this close to 2^32 and the new one this close to 0. */
const WRAP_WINDOW_MS = 60_000;

export interface DiagnosticsSample {
  uptimeMs: number | null;
  rssiDbm: number | null;
  /** esp_reset_reason_t; null when the firmware does not report it. */
  resetReasonCode: number | null;
  /** Receive time, ms since epoch. */
  at: number;
}

export interface DeviceDiagnosticsState {
  deviceId: string;
  sampledAt: number;
  uptimeMs: number | null;
  rssiDbm: number | null;
  resetReasonCode: number | null;
  /** Estimated moment of the last boot (ms since epoch); null when no uptime was ever seen. */
  bootAt: number | null;
}

export interface BootEvent {
  deviceId: string;
  bootAt: number;
  resetReasonCode: number | null;
  previousUptimeMs: number | null;
  observedAt: number;
}

/** esp_reset_reason_t as the user reads it; unknown and "unknown after flashing" give null. */
const RESET_LABELS: Record<number, string> = {
  1: 'Bật nguồn', 2: 'Nút reset', 3: 'Khởi động lại bằng phần mềm', 4: 'Treo chương trình (panic)',
  5: 'Watchdog ngắt', 6: 'Watchdog tác vụ', 7: 'Watchdog', 8: 'Thức dậy từ ngủ sâu', 9: 'Sụt nguồn (brownout)', 10: 'SDIO',
};

export function resetReasonLabel(code: number | null | undefined): string | null {
  return typeof code === 'number' ? RESET_LABELS[code] ?? null : null;
}

export class DeviceDiagnostics {
  private readonly states = new Map<string, DeviceDiagnosticsState>();
  private readonly bootListeners = new Set<(event: BootEvent) => void>();
  private readonly sampleListeners = new Set<(state: DeviceDiagnosticsState, boot: BootEvent | null) => void>();

  /** Puts back what was stored before a backend restart, so a restart is not mistaken for a boot. */
  restore(states: DeviceDiagnosticsState[]): void {
    for (const state of states) if (!this.states.has(state.deviceId)) this.states.set(state.deviceId, { ...state });
  }

  onBoot(listener: (event: BootEvent) => void): () => void {
    this.bootListeners.add(listener);
    return () => { this.bootListeners.delete(listener); };
  }

  onSample(listener: (state: DeviceDiagnosticsState, boot: BootEvent | null) => void): () => void {
    this.sampleListeners.add(listener);
    return () => { this.sampleListeners.delete(listener); };
  }

  get(deviceId: string): DeviceDiagnosticsState | undefined {
    const state = this.states.get(deviceId);
    return state ? { ...state } : undefined;
  }

  observe(deviceId: string, sample: DiagnosticsSample): BootEvent | null {
    const previous = this.states.get(deviceId);
    const uptime = sample.uptimeMs !== null && Number.isFinite(sample.uptimeMs) && sample.uptimeMs >= 0 ? sample.uptimeMs : null;
    let boot: BootEvent | null = null;
    let bootAt = previous?.bootAt ?? null;
    let resetReasonCode = previous?.resetReasonCode ?? null;

    if (previous?.uptimeMs != null && uptime !== null && uptime < previous.uptimeMs) {
      const wrapped = previous.uptimeMs > U32 - WRAP_WINDOW_MS && uptime < WRAP_WINDOW_MS;
      if (!wrapped) {
        bootAt = sample.at - uptime;
        resetReasonCode = null; // the reason of the previous boot no longer applies
        boot = { deviceId, bootAt, resetReasonCode: sample.resetReasonCode, previousUptimeMs: previous.uptimeMs, observedAt: sample.at };
      }
    } else if (bootAt === null && uptime !== null) {
      bootAt = sample.at - uptime; // first sighting: an estimate, not a boot event
    }
    if (sample.resetReasonCode !== null) resetReasonCode = sample.resetReasonCode;

    const state: DeviceDiagnosticsState = {
      deviceId, sampledAt: sample.at, uptimeMs: uptime ?? previous?.uptimeMs ?? null,
      rssiDbm: sample.rssiDbm ?? previous?.rssiDbm ?? null, resetReasonCode, bootAt,
    };
    this.states.set(deviceId, state);
    if (boot) for (const listener of [...this.bootListeners]) listener(boot);
    for (const listener of [...this.sampleListeners]) listener({ ...state }, boot);
    return boot;
  }
}

/** Owner-facing fields of the device snapshot. `bootAtEstimated` tells the UI to say "ước tính". */
export function diagnosticsView(state: DeviceDiagnosticsState | undefined) {
  if (!state) return {};
  return {
    rssiDbm: state.rssiDbm,
    uptimeMs: state.uptimeMs,
    bootAt: state.bootAt === null ? null : new Date(state.bootAt).toISOString(),
    bootAtEstimated: true,
    resetReason: resetReasonLabel(state.resetReasonCode),
    resetReasonCode: state.resetReasonCode,
    sampledAt: new Date(state.sampledAt).toISOString(),
  };
}
