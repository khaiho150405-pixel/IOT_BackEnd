import { WebCoreModule, WebTestingModule } from './web.module';
import { AppShellModule } from './app-shell/app-shell.module';
import { SessionModule } from './session/session.module';
import { DeviceControlModule } from './device-control/device-control.module';
import { MusicModule } from './music/music.module';
import { ConversationsModule } from './conversations/conversations.module';
import { EnvironmentModule } from './environment/environment.module';
import { SchedulesModule } from './schedules/schedules.module';
import { AlertsModule } from './alerts/alerts.module';
import { PushModule } from './push/push.module';
import { RulesModule } from './rules/rules.module';
import { SystemModule } from './system/system.module';
import { AssistantSettingsModule } from './assistant-settings/assistant-settings.module';
import { DemoModule } from './demo/demo.module';
import { LogsModule } from './logs/logs.module';

/**
 * Every web module, registered once in AppModule (main.ts). Packages fill their own module
 * and never edit this list or main.ts. WebTestingModule (POST /__test/clock) only exists
 * when AIOT_E2E=1.
 */
export const FEATURE_MODULES = [SessionModule, DeviceControlModule, MusicModule, ConversationsModule, EnvironmentModule, SchedulesModule, AlertsModule, PushModule, RulesModule, SystemModule, AssistantSettingsModule, DemoModule, LogsModule];

export function webModules(env: NodeJS.ProcessEnv = process.env) {
  return [WebCoreModule, AppShellModule, ...FEATURE_MODULES, ...(env.AIOT_E2E === '1' ? [WebTestingModule] : [])];
}
