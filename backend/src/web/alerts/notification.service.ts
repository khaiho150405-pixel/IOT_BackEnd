import { Inject, Injectable, Optional } from '@nestjs/common';
import { WebClock } from '../clock';
import { DatabaseService } from '../db/database.service';
import { LiveEvents } from '../live/live-events';
import type { AlertEventRow } from './entities';

/**
 * Tells people about an alert. This version only uses the in-app alert box: the alert row is
 * marked delivered "in_app" and open tabs get alert.opened / alert.closed over /api/live.
 * Package PS extends notify() with Web Push (it must still write the in-app box first).
 */
@Injectable()
export class NotificationService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(LiveEvents) private readonly events: LiveEvents,
    @Optional() @Inject(WebClock) private readonly clock?: WebClock,
  ) {}

  async notify(alert: AlertEventRow, change: 'opened' | 'closed'): Promise<void> {
    if (change === 'opened') {
      const deliveredAt = new Date(this.clock?.now() ?? Date.now());
      await (await this.database.dataSource()).getRepository<AlertEventRow>('WebAlertEvent')
        .update({ id: alert.id }, { delivery: 'in_app', deliveredAt });
      Object.assign(alert, { delivery: 'in_app', deliveredAt });
    }
    this.events.publish({ type: change === 'opened' ? 'alert.opened' : 'alert.closed', deviceId: alert.deviceId, refId: alert.id });
  }
}
