import { Thermometer } from 'lucide-react';
import type { NavItem } from '../../app/featureTypes';

/** MT: in the "Hội thoại" tab on phones, after Hội thoại (package HT, order 25). */
export const navItems: NavItem[] = [
  { id: 'environment', label: 'Môi trường', path: '/moi-truong', icon: Thermometer, tab: 'history', order: 30 },
];
