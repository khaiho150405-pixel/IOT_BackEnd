import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useConnection, useLiveState } from '../api/services';
import type { Connection } from '../api/types';
import { cn } from '../lib/utils';
import { StatusBadge } from './StatusBadge';
import { formatTime } from './format';

/** Opening the page starts "reconnecting" until the socket is up: wait this long before saying so. */
export const RECONNECT_BANNER_DELAY_MS = 1000;

/** The two always-visible connection chips (testids from PLAN 3.3). */
export function ConnectionPills({ connection, className }: { connection: Connection; className?: string }) {
  const { server, device } = connection;
  return (
    <div className={cn('pills flex flex-wrap items-center gap-2', className)}>
      <StatusBadge dot
        testId="conn-server"
        kind={server === 'offline' ? 'offline' : server}
        prefix="Máy chủ"
        label={server === 'online' ? 'Trực tuyến' : server === 'offline' ? 'Mất kết nối' : 'Đang kết nối lại'}
      />
      <StatusBadge dot testId="conn-device" kind={device.state} prefix="ESP32" />
    </div>
  );
}

type BannerTone = 'warn' | 'err' | 'info';
const BANNER_TONE: Record<BannerTone, string> = {
  warn: 'border-warning/30 bg-warning-soft text-warning',
  err: 'border-destructive/30 bg-destructive-soft text-destructive',
  info: 'border-border bg-accent text-foreground',
};

interface BannerProps {
  tone: BannerTone;
  icon: LucideIcon;
  title: ReactNode;
  /** Secondary line; `detailClassName` can hide it on small screens. */
  detail?: ReactNode;
  detailClassName?: string;
  role?: 'status' | 'note';
  state?: string;
  testId?: string;
}

/** A compact notice in the shell's banner stack: as tall as its text, not a full-width band. */
export function Banner({ tone, icon: Icon, title, detail, detailClassName, role = 'status', state, testId }: BannerProps) {
  return (
    <div role={role} data-state={state} data-testid={testId}
      className={cn('banner flex w-full items-start gap-2 rounded-lg border px-3 py-1.5 text-[13px] leading-snug md:w-fit md:max-w-3xl', BANNER_TONE[tone])}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
      <p className="min-w-0">
        <span className="font-semibold">{title}</span>
        {detail && <span className={cn('opacity-90', detailClassName)}> · {detail}</span>}
      </p>
    </div>
  );
}

/** Shown while the browser cannot reach the backend ("reconnecting" only after RECONNECT_BANNER_DELAY_MS). */
export function ConnBanner() {
  const { server } = useConnection();
  const live = useLiveState();
  const reconnecting = server === 'reconnecting';
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!reconnecting) return;
    const timer = setTimeout(() => setLate(true), RECONNECT_BANNER_DELAY_MS);
    return () => { clearTimeout(timer); setLate(false); };
  }, [reconnecting]);

  if (server === 'online' || (reconnecting && !late)) return null;
  const last = live.devicesAt ? `Dữ liệu cuối lúc ${formatTime(live.devicesAt)}.` : 'Chưa có dữ liệu.';
  return (
    <Banner tone={server === 'offline' ? 'err' : 'warn'} icon={server === 'offline' ? CloudOff : RefreshCw} state={server}
      title={server === 'offline' ? 'Mất kết nối máy chủ' : 'Đang kết nối lại với máy chủ…'}
      detail={`${last} Điều khiển tạm khóa; lệnh chưa gửi sẽ không tự gửi lại.`} />
  );
}
