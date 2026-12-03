import { Ellipsis, House } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AuthUser } from '../api/types';
import type { NavItem, NavTab } from './featureTypes';

/**
 * The one source of menu names for the desktop sidebar, the phone tab bar and the "Thêm" page.
 * Items come from src/features/<feature>/nav.ts; a phone tab borrows the label and icon of its first
 * item, so both layouts always say the same thing. Only "Thêm" (the rest) has its own name here.
 */
export const MORE_TAB = { label: 'Thêm', icon: Ellipsis, path: '/them' } as const;

/** Phone tab order. */
const TAB_ORDER: NavTab[] = ['room', 'schedule', 'history', 'more'];

/** The app's own "Phòng" entry, used until the room feature supplies a screen for "/". */
export const fallbackRoom: NavItem = { id: 'room', label: 'Phòng', path: '/', icon: House, tab: 'room', order: 0 };

export interface Tab {
  tab: NavTab;
  label: string;
  icon: LucideIcon;
  to: string;
  active: boolean;
}

export function pathMatches(current: string, target: string): boolean {
  return target === '/' ? current === '/' : current === target || current.startsWith(`${target}/`);
}

/** Entries this account may see: `ownerOnly` items only for role "owner". */
export function visibleNav(nav: NavItem[], user: AuthUser | null | undefined): NavItem[] {
  return nav.filter(item => !item.ownerOnly || user?.role === 'owner');
}

/** The phone tabs: a tab shows when it has a screen; "Thêm" always does. */
export function buildTabs(nav: NavItem[], pathname: string): Tab[] {
  return TAB_ORDER.flatMap((tab): Tab[] => {
    const items = nav.filter(item => item.tab === tab).sort((a, b) => a.order - b.order);
    const active = items.some(item => pathMatches(pathname, item.path));
    if (tab === 'more') {
      return [{ tab, label: MORE_TAB.label, icon: MORE_TAB.icon, to: MORE_TAB.path, active: active || pathMatches(pathname, MORE_TAB.path) }];
    }
    const lead = items[0];
    return lead ? [{ tab, label: lead.label, icon: lead.icon, to: lead.path, active }] : [];
  });
}

/** Phone: the other screens of the current tab (Hội thoại, Môi trường), listed above the page. */
export function tabSiblings(nav: NavItem[], pathname: string): NavItem[] {
  const here = nav.find(item => pathMatches(pathname, item.path));
  return here && here.tab !== 'more' ? nav.filter(item => item.tab === here.tab) : [];
}
