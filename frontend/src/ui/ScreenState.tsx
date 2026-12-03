import type { ReactNode } from 'react';
import { CloudOff, Inbox, LoaderCircle, Lock } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/** The four states every screen must handle (PLAN 3.3). */
export type ScreenStateKind = 'loading' | 'empty' | 'disconnected' | 'forbidden';

const DEFAULTS: Record<ScreenStateKind, { icon: LucideIcon; title: string; hint: string }> = {
  loading: { icon: LoaderCircle, title: 'Đang tải…', hint: '' },
  empty: { icon: Inbox, title: 'Chưa có dữ liệu', hint: 'Dữ liệu sẽ hiện ở đây khi có.' },
  disconnected: { icon: CloudOff, title: 'Mất kết nối máy chủ', hint: 'Đang thử kết nối lại. Dữ liệu cuối (nếu có) hiện bên dưới.' },
  forbidden: { icon: Lock, title: 'Cần đăng nhập', hint: 'Đăng nhập bằng tài khoản có quyền để xem mục này.' },
};

interface Props {
  kind: ScreenStateKind;
  title?: string;
  hint?: string;
  children?: ReactNode;
}

export function ScreenState({ kind, title, hint, children }: Props) {
  const text = DEFAULTS[kind];
  const Icon = text.icon;
  return (
    <div className="screen-state mx-auto grid max-w-md justify-items-center gap-2 px-4 py-10 text-center" role="status"
      aria-busy={kind === 'loading'} data-state={kind}>
      <span aria-hidden="true" className="mb-1 grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
        <Icon className={kind === 'loading' ? 'size-5 animate-spin motion-reduce:animate-[spin_3s_linear_infinite]' : 'size-5'} strokeWidth={1.75} />
      </span>
      <h2>{title ?? text.title}</h2>
      {(hint ?? text.hint) && <p className="text-sm text-muted-foreground">{hint ?? text.hint}</p>}
      {children && <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}
