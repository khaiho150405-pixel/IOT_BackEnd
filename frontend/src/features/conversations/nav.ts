import { MessagesSquare } from 'lucide-react';
import type { NavItem } from '../../app/featureTypes';

/** HT: leads the second phone tab, which is therefore named "Hội thoại" (Môi trường has order 30). */
export const navItems: NavItem[] = [
  { id: 'conversations', label: 'Hội thoại', path: '/hoi-thoai', icon: MessagesSquare, tab: 'history', order: 25 },
];
