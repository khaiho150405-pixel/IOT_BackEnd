import { ScrollText } from 'lucide-react';
import type { NavItem } from '../../app/featureTypes';

/** LG: Nhật ký, only for the owner account; on the phone it sits in "Thêm". */
export const navItems: NavItem[] = [
  { id: 'logs', label: 'Nhật ký', path: '/nhat-ky', icon: ScrollText, tab: 'more', order: 90, ownerOnly: true },
];
