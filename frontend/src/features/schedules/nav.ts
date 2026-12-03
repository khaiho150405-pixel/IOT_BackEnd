import { CalendarClock } from 'lucide-react';
import type { NavItem } from '../../app/featureTypes';

export const navItems: NavItem[] = [
  { id: 'schedules', label: 'Lịch', path: '/lich', icon: CalendarClock, tab: 'schedule', order: 20 },
];
