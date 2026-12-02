import type { FeatureRoute, NavItem } from './featureTypes';
import { navItems as room } from '../features/room/nav';
import { navItems as control } from '../features/control/nav';
import { navItems as conversations } from '../features/conversations/nav';
import { navItems as environment } from '../features/environment/nav';
import { navItems as schedules } from '../features/schedules/nav';
import { navItems as alerts } from '../features/alerts/nav';
import { navItems as push } from '../features/push/nav';
import { navItems as rules } from '../features/rules/nav';
import { navItems as system } from '../features/system/nav';
import { routes as roomRoutes } from '../features/room/routes';
import { routes as controlRoutes } from '../features/control/routes';
import { routes as conversationsRoutes } from '../features/conversations/routes';
import { routes as environmentRoutes } from '../features/environment/routes';
import { routes as schedulesRoutes } from '../features/schedules/routes';
import { routes as alertsRoutes } from '../features/alerts/routes';
import { routes as pushRoutes } from '../features/push/routes';
import { routes as rulesRoutes } from '../features/rules/routes';
import { routes as systemRoutes } from '../features/system/routes';

/** The single place that lists the nine features. Packages edit their own folder, not this file. */
export const featureNav: NavItem[] = [
  ...room, ...control, ...conversations, ...environment, ...schedules, ...alerts, ...push, ...rules, ...system,
];

export const featureRoutes: FeatureRoute[] = [
  ...roomRoutes, ...controlRoutes, ...conversationsRoutes, ...environmentRoutes, ...schedulesRoutes,
  ...alertsRoutes, ...pushRoutes, ...rulesRoutes, ...systemRoutes,
];

/** The app's own "Phòng" entry, used until the room feature supplies a screen for "/". */
const fallbackRoom: NavItem = { id: 'room', label: 'Phòng', path: '/', icon: '⌂', tab: 'room', order: 0 };

export function buildNav(items: NavItem[] = featureNav, routes: FeatureRoute[] = featureRoutes): NavItem[] {
  const hasRoot = routes.some(route => route.path === '/') || items.some(item => item.path === '/');
  const merged = hasRoot ? items : [fallbackRoom, ...items];
  const seen = new Set<string>();
  return merged
    .filter(item => (seen.has(item.path) ? false : (seen.add(item.path), true)))
    .sort((a, b) => a.order - b.order);
}

export function hasFeatureRoot(routes: FeatureRoute[] = featureRoutes): boolean {
  return routes.some(route => route.path === '/');
}
