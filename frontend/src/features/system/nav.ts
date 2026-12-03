import { Settings } from 'lucide-react';
import type { NavItem } from '../../app/featureTypes';

/** AI: màn Hệ thống nằm trong tab "Thêm" trên điện thoại. */
export const navItems: NavItem[] = [
  { id: 'system', label: 'Hệ thống', path: '/he-thong', icon: Settings, tab: 'more', order: 80 },
];
