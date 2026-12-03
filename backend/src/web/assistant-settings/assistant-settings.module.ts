import { Global, Module } from '@nestjs/common';
import { AssistantSettingsController } from './assistant-settings.controller';
import { AssistantSettingsService } from './assistant-settings.service';

/** AI: GET/PATCH /api/assistant/settings. Global để màn Hệ thống (SystemModule) đọc nhà cung cấp thực tế. */
@Global()
@Module({ controllers: [AssistantSettingsController], providers: [AssistantSettingsService], exports: [AssistantSettingsService] })
export class AssistantSettingsModule {}
