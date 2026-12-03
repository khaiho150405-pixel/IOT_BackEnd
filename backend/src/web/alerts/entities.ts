import { EntitySchema } from 'typeorm';

/** 'rule': a one-off notice sent by a rule (package LU), stored already closed. */
export type AlertEventKind = 'temperature_high' | 'temperature_low' | 'humidity_high' | 'humidity_low' | 'offline' | 'rule';
/** Why an alert closed: value back inside the limits, board back online, alerts turned off, backend restarted. */
export type AlertCloseReason = 'recovered' | 'online' | 'disabled' | 'restart';

/** One alert from the moment it opens until it closes (SPEC 6 "Lần chạy và cảnh báo"). */
export interface AlertEventRow {
  id: string;
  deviceId: string;
  kind: AlertEventKind;
  state: 'open' | 'closed';
  message: string;
  /** Value when it opened (null for offline) and the limit it crossed. */
  value: number | null;
  threshold: number | null;
  openedAt: Date;
  closedAt: Date | null;
  closeValue: number | null;
  closeReason: AlertCloseReason | null;
  /** Where the alert was delivered: "in_app" today; package PS adds Push. */
  delivery: string | null;
  deliveredAt: Date | null;
}

/** The alert limits (one row, id "room"), imported once from alert-settings.json. */
export interface AlertSettingsRow {
  id: string;
  enabled: boolean;
  temperatureHigh: number;
  temperatureLow: number;
  humidityHigh: number;
  humidityLow: number;
  holdSeconds: number;
  version: number;
  /** "alert-settings.json" or "default" for the first row; "api" after a change. */
  source: string;
  updatedAt: Date;
}

export function entities(postgres: boolean) {
  const date = postgres ? 'timestamptz' : 'datetime';
  return [
    new EntitySchema<AlertEventRow>({
      name: 'WebAlertEvent', tableName: 'web_alert_events',
      columns: {
        id: { type: String, length: 36, primary: true },
        deviceId: { type: String, length: 64 },
        kind: { type: String, length: 32 },
        state: { type: String, length: 16 },
        message: { type: 'text' },
        value: { type: 'float', nullable: true },
        threshold: { type: 'float', nullable: true },
        openedAt: { type: date },
        closedAt: { type: date, nullable: true },
        closeValue: { type: 'float', nullable: true },
        closeReason: { type: String, length: 16, nullable: true },
        delivery: { type: String, length: 32, nullable: true },
        deliveredAt: { type: date, nullable: true },
      },
      indices: [{ name: 'IDX_web_alert_events_device_time', columns: ['deviceId', 'openedAt', 'id'] }],
    }),
    new EntitySchema<AlertSettingsRow>({
      name: 'WebAlertSettings', tableName: 'web_alert_settings',
      columns: {
        id: { type: String, length: 16, primary: true },
        enabled: { type: Boolean },
        temperatureHigh: { type: 'float' },
        temperatureLow: { type: 'float' },
        humidityHigh: { type: 'float' },
        humidityLow: { type: 'float' },
        holdSeconds: { type: 'float' },
        version: { type: Number },
        source: { type: String, length: 32 },
        updatedAt: { type: date },
      },
    }),
  ];
}
