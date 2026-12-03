import { describe, expect, it } from 'vitest';
import { Bell, CalendarClock, MessagesSquare, NotebookText, Thermometer } from 'lucide-react';
import type { AuthUser } from '../api/types';
import { fallbackRoom, buildTabs, tabSiblings, visibleNav } from './nav';
import type { NavItem } from './featureTypes';

const nav: NavItem[] = [
  fallbackRoom,
  { id: 'schedules', label: 'Lịch', path: '/lich', icon: CalendarClock, tab: 'schedule', order: 20 },
  { id: 'environment', label: 'Môi trường', path: '/moi-truong', icon: Thermometer, tab: 'history', order: 30 },
  { id: 'conversations', label: 'Hội thoại', path: '/hoi-thoai', icon: MessagesSquare, tab: 'history', order: 25 },
  { id: 'push', label: 'Thông báo', path: '/thong-bao', icon: Bell, tab: 'more', order: 12 },
  { id: 'log', label: 'Nhật ký', path: '/nhat-ky', icon: NotebookText, tab: 'more', order: 90, ownerOnly: true },
];
const user = (role: AuthUser['role']): AuthUser => ({ id: '1', username: 'u', displayName: 'U', role, expiresAt: null });

describe('nav.ts: one source of names for sidebar and tab bar', () => {
  it('names each phone tab after its first item, so the tab says "Hội thoại" like the sidebar', () => {
    const tabs = buildTabs(nav, '/moi-truong');
    expect(tabs.map(tab => tab.label)).toEqual(['Phòng', 'Lịch', 'Hội thoại', 'Thêm']);
    expect(tabs.find(tab => tab.tab === 'history')).toMatchObject({ to: '/hoi-thoai', icon: MessagesSquare, active: true });
    expect(tabs.find(tab => tab.tab === 'room')?.active).toBe(false);
  });

  it('marks "Thêm" active on /them and on its items', () => {
    expect(buildTabs(nav, '/them').find(tab => tab.tab === 'more')?.active).toBe(true);
    expect(buildTabs(nav, '/thong-bao').find(tab => tab.tab === 'more')?.active).toBe(true);
  });

  it('lists the other screens of the current tab', () => {
    expect(tabSiblings(nav, '/hoi-thoai').map(item => item.label)).toEqual(['Môi trường', 'Hội thoại']);
    expect(tabSiblings(nav, '/thong-bao')).toEqual([]);
  });

  it('shows owner-only entries (Nhật ký) to the owner account only', () => {
    expect(visibleNav(nav, null).some(item => item.id === 'log')).toBe(false);
    expect(visibleNav(nav, user('member')).some(item => item.id === 'log')).toBe(false);
    expect(visibleNav(nav, user('owner')).some(item => item.id === 'log')).toBe(true);
  });
});
