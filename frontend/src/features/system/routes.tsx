import type { FeatureRoute } from '../../app/featureTypes';
import { SystemPage } from './SystemPage';

/** AI: số đo máy chủ và cài đặt trợ lý chỉ dành cho tài khoản đã đăng nhập. */
export const routes: FeatureRoute[] = [
  { path: '/he-thong', element: <SystemPage />, requiresLogin: true },
];
