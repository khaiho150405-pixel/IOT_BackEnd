import { useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown, Clock, Cpu, Droplets, House, Lightbulb, Thermometer } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import './room.css';
import { useConnection, useDevices, useSession } from '../../api/services';
import type { DeviceView } from '../../api/types';
import { Button, ScreenState, StatusBadge, formatAge, formatDateTime, formatNumber, formatTime } from '../../ui';
import { ControlPanel } from '../control/ControlPanel';
import type { ControlLayout } from '../control/ControlPanel';
import { SectionCard } from '../control/SectionCard';
import { formatUptime } from './format';
import { LatencyPanel } from '../latency/LatencyPanel';

function ledText(device: DeviceView): string {
  if (device.connected === false && device.ledEnabled === undefined) return 'Chưa rõ';
  if (device.ledEnabled === true) return 'Bật';
  if (device.ledEnabled === false) return 'Tắt';
  return 'Chưa rõ';
}

/** One of the three main readings. All three share one type size (owner review 03/12). */
function Kpi({ icon: Icon, label, testId, children }: { icon: LucideIcon; label: string; testId: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-1 rounded-lg bg-muted px-2.5 py-3 sm:px-3" data-kpi>
      <dt className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="truncate">{label}</span>
      </dt>
      <dd className="m-0 text-xl leading-tight font-semibold tabular-nums min-[380px]:text-2xl xl:text-3xl" data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

function StatusCard({ device, className }: { device: DeviceView; className?: string }) {
  const connection = useConnection();
  const sample = connection.device.lastSampleAt;
  const sensor = device.sensor;
  const footer = (
    <>
      <p className={sample ? 'flex items-center gap-1.5' : 'flex items-center gap-1.5 font-medium text-destructive'} data-testid="room-sample">
        <Clock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
        {sample ? `Mẫu cuối lúc ${formatTime(sample)}` : 'Chưa có mẫu'}
        {sample && connection.device.state !== 'online' ? ' (dữ liệu cũ, ESP32 không báo thêm)' : ''}
      </p>
      {sample && <p data-testid="room-sample-age">Tuổi mẫu: <span className="tabular-nums">{formatAge(sample)}</span></p>}
    </>
  );
  return (
    <SectionCard titleId="room-title" title={device.name} icon={House} className={className} footer={footer}
      action={<StatusBadge kind={connection.device.state === 'unknown' ? 'unknown' : device.connected ? 'online' : 'offline'} />}>
      <dl className="grid grid-cols-3 gap-2 sm:gap-3" data-testid="room-kpis">
        <Kpi icon={Thermometer} label="Nhiệt độ" testId="room-temperature">{formatNumber(sensor?.temperature, '°C')}</Kpi>
        <Kpi icon={Droplets} label="Độ ẩm" testId="room-humidity">{formatNumber(sensor?.humidity, '%', 0)}</Kpi>
        <Kpi icon={Lightbulb} label="Đèn" testId="room-led">{ledText(device)}</Kpi>
      </dl>
    </SectionCard>
  );
}

const DIAG_COLLAPSED_KEY = 'aiot.room.diagCollapsed';

/** Per-viewer convenience only: a blocked storage just means the card starts open. */
function readCollapsed(): boolean {
  try { return localStorage.getItem(DIAG_COLLAPSED_KEY) === '1'; } catch { return false; }
}

function saveCollapsed(collapsed: boolean) {
  try { localStorage.setItem(DIAG_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch { /* not remembered */ }
}

function Fact({ label, testId, children }: { label: string; testId?: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="m-0 text-sm font-medium tabular-nums" data-testid={testId}>{children}</dd>
    </div>
  );
}

/** Only accounts that may see diagnostics get these fields from the backend (never guests). Secondary: small and collapsible. */
function DiagnosticsCard({ device, className }: { device: DeviceView; className?: string }) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = () => setCollapsed(value => { saveCollapsed(!value); return !value; });
  const reset = device.resetReason ?? 'Không xác định';
  return (
    <SectionCard titleId="diag-title" title="Chẩn đoán ESP32" icon={Cpu} size="compact" className={className}
      contentId="diag-body" collapsed={collapsed}
      action={(
        <Button variant="ghost" size="sm" aria-expanded={!collapsed} aria-controls="diag-body" onClick={toggle} data-testid="diag-toggle">
          {collapsed ? 'Mở rộng' : 'Thu gọn'}
          <ChevronDown aria-hidden="true" className={collapsed ? 'size-4' : 'size-4 rotate-180'} />
        </Button>
      )}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
        <Fact label="Sóng Wi-Fi" testId="diag-rssi">{typeof device.rssiDbm === 'number' ? `${device.rssiDbm} dBm` : '—'}</Fact>
        <Fact label="Đã chạy liên tục" testId="diag-uptime">{formatUptime(device.uptimeMs)}</Fact>
        <Fact label={`Khởi động gần nhất${device.bootAtEstimated !== false ? ' (ước tính)' : ''}`} testId="diag-boot">
          {device.bootAt ? formatDateTime(device.bootAt) : 'Không xác định'}
        </Fact>
        <Fact label="Lý do khởi động" testId="diag-reset">{reset}</Fact>
        <Fact label="Chẩn đoán lúc">{device.sampledAt ? formatTime(device.sampledAt) : '—'}</Fact>
      </dl>
    </SectionCard>
  );
}

/*
 * Bento grid from lg (≥ 1024 px): row 1 readings (7/12) + lamp (5/12), row 2 music (5/12) + typed
 * command (7/12), then the diagnostics strip across the width. Cells of one row stretch to the same
 * height. Guests get the readings next to one "sign in to control" card. Phones: one column.
 */
const STATUS_CELL = 'lg:col-span-7';
const CONTROL_LAYOUT: ControlLayout = {
  led: 'lg:col-span-5',
  music: 'lg:col-span-5',
  text: 'lg:col-span-7',
  guest: 'lg:col-span-5',
};
const WIDE_CELL = 'lg:col-span-12';

/**
 * Màn Phòng: the three readings first, then lamp, music and typed command, then the owner's
 * diagnostics (secondary). Guests see the public view with a way to sign in.
 */
export function RoomPage() {
  const { signedIn } = useSession();
  const { devices, primary, live } = useDevices();
  // Latency measuring mode (G1): /app/?do-tre=1
  const measuring = new URLSearchParams(useLocation().search).get('do-tre') === '1';

  if (devices === null) {
    return live.server === 'offline'
      ? <ScreenState kind="disconnected" hint="Chưa có dữ liệu để hiện. Trang sẽ tự thử lại." />
      : <ScreenState kind="loading" />;
  }
  if (!primary) return <ScreenState kind="empty" title="Chưa có thiết bị" hint="Bật ESP32 và đợi thiết bị kết nối với máy chủ." />;

  return (
    <div className="grid gap-4">
      <h2>Phòng</h2>
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-12" data-testid="room-grid">
        <StatusCard device={primary} className={STATUS_CELL} />
        <ControlPanel device={primary} layout={CONTROL_LAYOUT} />
        {signedIn && primary.sampledAt !== undefined && <DiagnosticsCard device={primary} className={WIDE_CELL} />}
        {signedIn && measuring && <div className={`min-w-0 ${WIDE_CELL}`}><LatencyPanel device={primary} /></div>}
      </div>
    </div>
  );
}
