import type { FeatureRoute } from '../../app/featureTypes';
import { RulesPage } from './RulesPage';

export const routes: FeatureRoute[] = [
  { path: '/luat', element: <RulesPage />, requiresLogin: true },
];
