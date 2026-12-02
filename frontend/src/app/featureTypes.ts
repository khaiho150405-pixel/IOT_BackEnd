import type { ReactNode } from 'react';

/** Which mobile tab an item belongs to (Phòng, Lịch, Lịch sử, Thêm). Desktop lists every item. */
export type NavTab = 'room' | 'schedule' | 'history' | 'more';

/** A menu entry. A feature that has no screen yet exports an empty list, so nothing shows. */
export interface NavItem {
  id: string;
  label: string;
  /** Absolute path under /app, for example "/lich". */
  path: string;
  /** One short glyph; decorative, the label carries the meaning. */
  icon: string;
  tab: NavTab;
  /** Lower comes first. The fallback Phòng screen uses 0. */
  order: number;
}

export interface FeatureRoute {
  path: string;
  element: ReactNode;
  /** Guests see the "Cần đăng nhập" state instead of the element. */
  requiresLogin?: boolean;
}
