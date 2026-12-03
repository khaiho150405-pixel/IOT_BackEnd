import { Workflow } from 'lucide-react';
import type { NavItem } from '../../app/featureTypes';

/** LU: under "Thêm" on phones, next to Cảnh báo. */
export const navItems: NavItem[] = [
  { id: 'rules', label: 'Luật tự động', path: '/luat', icon: Workflow, tab: 'more', order: 20 },
];
