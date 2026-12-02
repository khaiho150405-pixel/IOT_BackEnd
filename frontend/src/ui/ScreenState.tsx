import type { ReactNode } from 'react';

/** The four states every screen must handle (PLAN 3.3). */
export type ScreenStateKind = 'loading' | 'empty' | 'disconnected' | 'forbidden';

const DEFAULTS: Record<ScreenStateKind, { glyph: string; title: string; hint: string }> = {
  loading: { glyph: '', title: 'Đang tải…', hint: '' },
  empty: { glyph: '∅', title: 'Chưa có dữ liệu', hint: 'Dữ liệu sẽ hiện ở đây khi có.' },
  disconnected: { glyph: '○', title: 'Mất kết nối máy chủ', hint: 'Đang thử kết nối lại. Dữ liệu cuối (nếu có) hiện bên dưới.' },
  forbidden: { glyph: '🔒', title: 'Cần đăng nhập', hint: 'Đăng nhập bằng tài khoản có quyền để xem mục này.' },
};

interface Props {
  kind: ScreenStateKind;
  title?: string;
  hint?: string;
  children?: ReactNode;
}

export function ScreenState({ kind, title, hint, children }: Props) {
  const text = DEFAULTS[kind];
  return (
    <div className="screen-state" role="status" aria-busy={kind === 'loading'} data-state={kind}>
      {kind === 'loading' ? <div className="spinner" aria-hidden="true" /> : <div className="glyph" aria-hidden="true">{text.glyph}</div>}
      <h2>{title ?? text.title}</h2>
      {(hint ?? text.hint) && <p className="muted">{hint ?? text.hint}</p>}
      {children}
    </div>
  );
}
