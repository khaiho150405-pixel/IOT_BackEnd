import type { FeatureRoute } from '../../app/featureTypes';
import { LogsPage } from './LogsPage';

export const routes: FeatureRoute[] = [
  { path: '/nhat-ky', element: <LogsPage />, requiresLogin: true },
];
