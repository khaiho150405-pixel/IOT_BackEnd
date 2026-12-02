import type { FeatureRoute } from '../../app/featureTypes';
import { AlertsPage } from './AlertsPage';

export const routes: FeatureRoute[] = [
  { path: '/canh-bao', element: <AlertsPage />, requiresLogin: true },
];
