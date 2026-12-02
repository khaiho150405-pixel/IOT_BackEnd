export type AlertKind = 'temperature_high' | 'temperature_low' | 'humidity_high' | 'humidity_low' | 'offline' | 'rule';
export type CloseReason = 'recovered' | 'online' | 'disabled' | 'restart';

/** One alert from GET /api/devices/:id/alerts (backend web/alerts/alerts.controller.ts). */
export interface AlertItem {
  id: string;
  deviceId: string;
  kind: AlertKind;
  state: 'open' | 'closed';
  message: string;
  value: number | null;
  threshold: number | null;
  openedAt: string;
  closedAt: string | null;
  closeValue: number | null;
  closeReason: CloseReason | null;
  delivery: string | null;
  deliveredAt: string | null;
}

export interface AlertLimits {
  enabled: boolean;
  temperatureHigh: number;
  temperatureLow: number;
  humidityHigh: number;
  humidityLow: number;
  holdSeconds: number;
}

export interface AlertsPage {
  active: AlertItem[];
  items: AlertItem[];
  nextCursor: string | null;
  settings: AlertLimits;
}

export const KIND_LABELS: Record<AlertKind, string> = {
  temperature_high: 'Nhiệt độ cao', temperature_low: 'Nhiệt độ thấp',
  humidity_high: 'Độ ẩm cao', humidity_low: 'Độ ẩm thấp', offline: 'ESP32 mất kết nối', rule: 'Thông báo từ luật',
};

const REASONS: Record<CloseReason, string> = {
  recovered: 'trở lại trong ngưỡng', online: 'ESP32 kết nối lại', disabled: 'cảnh báo bị tắt', restart: 'máy chủ khởi động lại',
};

const unitOf = (kind: AlertKind) => (kind.startsWith('temperature') ? '°C' : kind.startsWith('humidity') ? '%' : '');
const comma = (value: number) => value.toFixed(1).replace('.', ',');

/** "34,5 °C (ngưỡng 33,0 °C)"; empty for offline. */
export function valueText(alert: Pick<AlertItem, 'kind' | 'value' | 'threshold'>): string {
  if (alert.value === null) return '';
  const unit = unitOf(alert.kind);
  return `${comma(alert.value)} ${unit}${alert.threshold === null ? '' : ` (ngưỡng ${comma(alert.threshold)} ${unit})`}`;
}

/** "Đã phục hồi: trở lại trong ngưỡng, 32,4 °C". */
export function closeText(alert: Pick<AlertItem, 'kind' | 'closeReason' | 'closeValue'>): string {
  const reason = alert.closeReason ? REASONS[alert.closeReason] : 'không rõ lý do';
  return `Đã phục hồi: ${reason}${alert.closeValue === null ? '' : `, ${comma(alert.closeValue)} ${unitOf(alert.kind)}`}`;
}

/** "45 giây", "12 phút", "2 giờ 5 phút". */
export function durationText(fromIso: string, to: number): string {
  const seconds = Math.max(0, Math.round((to - Date.parse(fromIso)) / 1000));
  if (seconds < 60) return `${seconds} giây`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} phút`;
  return `${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ''}`;
}

export function limitsText(limits: AlertLimits): string {
  if (!limits.enabled) return 'Cảnh báo cảm biến đang tắt. Cảnh báo mất kết nối vẫn được ghi.';
  return `Ngưỡng: nhiệt độ ${comma(limits.temperatureLow)}–${comma(limits.temperatureHigh)} °C, độ ẩm ${comma(limits.humidityLow)}–${comma(limits.humidityHigh)} %. ` +
    `Báo khi vượt liên tục ${limits.holdSeconds} giây; phục hồi khi đã về trong ngưỡng thêm 0,5 °C hoặc 2 điểm %.`;
}
