import type { NavItem } from '../../app/featureTypes';

/** HT: leads the "Lịch sử" tab on phones (Môi trường has order 30). */
export const navItems: NavItem[] = [
  { id: 'conversations', label: 'Hội thoại', path: '/hoi-thoai', icon: '✉', tab: 'history', order: 25 },
];
