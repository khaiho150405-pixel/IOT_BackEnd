import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * Which mobile tab an item belongs to. A tab is named after its first item (lowest `order`), so the
 * phone and the desktop sidebar always show the same words ("Hội thoại", not "Lịch sử"); `more` is "Thêm".
 */
export type NavTab = 'room' | 'schedule' | 'history' | 'more';

/** A menu entry. A feature that has no screen yet exports an empty list, so nothing shows. */
export interface NavItem {
  id: string;
  label: string;
  /** Absolute path under /app, for example "/lich". */
  path: string;
  /** A lucide-react icon (decorative, the label carries the meaning), drawn 18 × 18, stroke 1.75. */
  icon: LucideIcon;
  tab: NavTab;
  /** Lower comes first. The fallback Phòng screen uses 0. */
  order: number;
  /** Only the owner account (role "owner") sees this entry, e.g. "Nhật ký" of package LG. */
  ownerOnly?: boolean;
}

export interface FeatureRoute {
  path: string;
  element: ReactNode;
  /** Guests see the "Cần đăng nhập" state instead of the element. */
  requiresLogin?: boolean;
}
