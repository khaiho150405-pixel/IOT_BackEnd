import type { FeatureRoute } from '../../app/featureTypes';
import { ConversationsPage } from './ConversationsPage';

export const routes: FeatureRoute[] = [
  { path: '/hoi-thoai', element: <ConversationsPage />, requiresLogin: true },
];
