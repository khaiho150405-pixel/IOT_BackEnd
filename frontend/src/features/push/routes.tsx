import type { FeatureRoute } from '../../app/featureTypes';
import { PushPage } from './PushPage';

/** PS: bật/tắt Web Push trên điện thoại này (cần đăng nhập). */
export const routes: FeatureRoute[] = [
  { path: '/thong-bao', element: <PushPage />, requiresLogin: true },
];
