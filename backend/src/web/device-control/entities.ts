import { EntitySchema } from 'typeorm';

/** Last diagnostics per device (kept across backend restarts so a restart is not seen as a boot). */
export interface DeviceDiagnosticsRow {
  deviceId: string;
  sampledAt: Date;
  uptimeMs: number | null;
  rssiDbm: number | null;
  resetReason: number | null;
  bootAt: Date | null;
}

/** One row per boot the backend observed (uptime went down). */
export interface DeviceBootRow {
  id: string;
  deviceId: string;
  bootAt: Date;
  resetReason: number | null;
  previousUptimeMs: number | null;
  observedAt: Date;
}

export function entities(postgres: boolean) {
  const date = postgres ? 'timestamptz' : 'datetime';
  return [
    new EntitySchema<DeviceDiagnosticsRow>({
      name: 'WebDeviceDiagnostics', tableName: 'web_device_diagnostics',
      columns: {
        deviceId: { type: String, length: 64, primary: true },
        sampledAt: { type: date },
        uptimeMs: { type: 'float', nullable: true },
        rssiDbm: { type: Number, nullable: true },
        resetReason: { type: Number, nullable: true },
        bootAt: { type: date, nullable: true },
      },
    }),
    new EntitySchema<DeviceBootRow>({
      name: 'WebDeviceBoot', tableName: 'web_device_boots',
      columns: {
        id: { type: String, length: 36, primary: true },
        deviceId: { type: String, length: 64 },
        bootAt: { type: date },
        resetReason: { type: Number, nullable: true },
        previousUptimeMs: { type: 'float', nullable: true },
        observedAt: { type: date },
      },
      indices: [{ name: 'IDX_web_device_boots_device_time', columns: ['deviceId', 'observedAt'] }],
    }),
  ];
}
