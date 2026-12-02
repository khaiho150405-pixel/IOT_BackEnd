import type { FeatureRoute } from '../../app/featureTypes';
import { SchedulesPage } from './SchedulesPage';

/** Timers and light schedules: accounts only (guests get "Cần đăng nhập"). */
export const routes: FeatureRoute[] = [{ path: '/lich', element: <SchedulesPage />, requiresLogin: true }];
