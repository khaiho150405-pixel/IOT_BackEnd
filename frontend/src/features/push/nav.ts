import type { NavItem } from '../../app/featureTypes';

/** PS: "Thông báo" under "Thêm" on phones, next to Cảnh báo. */
export const navItems: NavItem[] = [
  { id: 'push', label: 'Thông báo', path: '/thong-bao', icon: '◉', tab: 'more', order: 12 },
];
