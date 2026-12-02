import type { FeatureRoute } from '../../app/featureTypes';
import { EnvironmentPage } from './EnvironmentPage';

/** MT: history and CSV need an account (device:view). */
export const routes: FeatureRoute[] = [
  { path: '/moi-truong', element: <EnvironmentPage />, requiresLogin: true },
];
