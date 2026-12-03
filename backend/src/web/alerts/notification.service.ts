import { Inject, Injectable, Optional } from '@nestjs/common';
import { WebClock } from '../clock';
import { DatabaseService } from '../db/database.service';
import { LiveEvents } from '../live/live-events';
import { PushService } from '../push/push.service';
import type { AlertEventRow } from './entities';

/**
 * Tells people about an alert. The in-app alert box always comes first: the alert row is marked
 * delivered "in_app" and open tabs get alert.opened / alert.closed over /api/live. Then (PS) a new
 * alert is also sent by Web Push to the subscribed phones, in the background: a slow or failing
 * push service never delays the alert box; delivery becomes "in_app,push" once one phone got it.
 */
@Injectable()
export class NotificationService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(LiveEvents) private readonly events: LiveEvents,
    @Optional() @Inject(WebClock) private readonly clock?: WebClock,
    @Optional() @Inject(PushService) private readonly push?: PushService,
  ) {}

  async notify(alert: AlertEventRow, change: 'opened' | 'closed'): Promise<void> {
    if (change === 'opened') {
      const deliveredAt = new Date(this.clock?.now() ?? Date.now());
      await (await this.database.dataSource()).getRepository<AlertEventRow>('WebAlertEvent')
        .update({ id: alert.id }, { delivery: 'in_app', deliveredAt });
      Object.assign(alert, { delivery: 'in_app', deliveredAt });
    }
    this.events.publish({ type: change === 'opened' ? 'alert.opened' : 'alert.closed', deviceId: alert.deviceId, refId: alert.id });
    if (change === 'opened' && this.push) this.pushed = this.sendPush(alert);
  }

  /** Last Web Push run (tests wait on it). */
  pushed?: Promise<void>;

  private async sendPush(alert: AlertEventRow) {
    try {
      if (!await this.push!.sendAlert(alert)) return;
      await (await this.database.dataSource()).getRepository<AlertEventRow>('WebAlertEvent').update({ id: alert.id }, { delivery: 'in_app,push' });
    } catch (error) {
      console.warn(`[Push] alert ${alert.id} not sent: ${(error as Error).message}`);
    }
  }
}
