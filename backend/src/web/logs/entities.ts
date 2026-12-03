import { EntitySchema } from 'typeorm';

export type DeviceEventKind = 'connected' | 'disconnected' | 'ack_timeout';

/**
 * ESP32 connection history for the Nhật ký tab "Thiết bị" (package LG). Restarts are read from
 * web_device_boots (device-control), so they are not copied here.
 */
export interface DeviceEventRow {
  id: string;
  deviceId: string;
  at: Date;
  kind: DeviceEventKind;
  level: 'info' | 'warn' | 'error';
  /** Why, in words: close code and duration, heartbeat timeout, the command without ACK. */
  detail: string | null;
}

export function entities(postgres: boolean) {
  const date = postgres ? 'timestamptz' : 'datetime';
  return [
    new EntitySchema<DeviceEventRow>({
      name: 'WebDeviceEvent', tableName: 'web_device_events',
      columns: {
        id: { type: String, length: 36, primary: true },
        deviceId: { type: String, length: 64 },
        at: { type: date },
        kind: { type: String, length: 24 },
        level: { type: String, length: 8 },
        detail: { type: String, length: 240, nullable: true },
      },
      indices: [
        { name: 'IDX_web_device_events_time', columns: ['at', 'id'] },
        { name: 'IDX_web_device_events_device_time', columns: ['deviceId', 'at'] },
      ],
    }),
  ];
}
