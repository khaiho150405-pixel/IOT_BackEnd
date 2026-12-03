import type { FeatureRoute } from '../../app/featureTypes';
import { RoomPage } from './RoomPage';

/** "/" is the room: guests see the public view, signed-in accounts also get diagnostics and controls. */
export const routes: FeatureRoute[] = [{ path: '/', element: <RoomPage /> }];
