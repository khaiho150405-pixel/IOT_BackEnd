import { TriangleAlert } from 'lucide-react';
import type { NavItem } from '../../app/featureTypes';

/** CB: under "Thêm" on phones (rules of package LU will sit next to it). */
export const navItems: NavItem[] = [
  { id: 'alerts', label: 'Cảnh báo', path: '/canh-bao', icon: TriangleAlert, tab: 'more', order: 10 },
];
