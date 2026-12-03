import { Body, Controller, Get, Inject, Patch, Req } from '@nestjs/common';
import { Require, clientIp, clientSource, currentUser } from '../../auth/auth.guard';
import { AuthService } from '../../auth/auth.service';
import { Idempotent } from '../db/idempotency';
import { AssistantSettingsService } from './assistant-settings.service';

@Controller('api/assistant')
export class AssistantSettingsController {
  constructor(
    @Inject(AssistantSettingsService) private readonly settings: AssistantSettingsService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  /** Giá trị đang có hiệu lực, phiên bản, lựa chọn hợp lệ và nhà cung cấp thực tế. */
  @Get('settings')
  @Require('authenticated')
  get() {
    return this.settings.view();
  }

  /**
   * Thân { version, wakeWordEnabled?, wakeNames?, provider?, voice?, fallbackEnabled?, asrMinConfidence? }:
   * chỉ trường gửi lên được đổi. version khác phiên bản hiện tại thì 409 VERSION_CONFLICT.
   */
  @Patch('settings')
  @Require('device:manage')
  @Idempotent({ required: true })
  async patch(@Req() req: any, @Body() body: unknown) {
    const user = currentUser(req);
    const entry = { user, source: clientSource(req), action: 'assistant:settings', ip: clientIp(req) };
    try {
      const view = await this.settings.update(body, user);
      void this.auth.audit({ ...entry, detail: `version ${view.version}` });
      return view;
    } catch (error) {
      void this.auth.audit({ ...entry, result: 'error', detail: String((error as Error).message).slice(0, 200) });
      throw error;
    }
  }
}
