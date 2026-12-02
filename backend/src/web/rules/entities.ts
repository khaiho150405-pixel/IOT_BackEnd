import { EntitySchema } from 'typeorm';

/** ok · unconfirmed (LED sent, no ACK) · failed · skipped (cooldown, hourly limit, own event, missed). */
export type RuleRunResult = 'running' | 'ok' | 'unconfirmed' | 'failed' | 'skipped';

export interface RuleRow {
  id: string;
  deviceId: string;
  name: string;
  enabled: boolean;
  /** JSON of the validated condition / action (web/rules/schema.ts). */
  condition: string;
  action: string;
  cooldownSeconds: number;
  maxPerHour: number;
  version: number;
  lastRunAt: Date | null;
  lastResult: RuleRunResult | null;
  lastDetail: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** One trigger of a rule. id = "<ruleId>@<trigger key>": inserting it is the lock (runs at most once). */
export interface RuleRunRow {
  id: string;
  ruleId: string;
  deviceId: string;
  /** What made the condition true, in words ("Độ ẩm 86 % > 85 % liên tục 60 giây"). */
  trigger: string;
  triggeredAt: Date;
  finishedAt: Date | null;
  result: RuleRunResult;
  detail: string | null;
  /** LED actions: true = ESP32 acknowledged, false = sent without ACK or not sent; null for other actions. */
  ledConfirmed: boolean | null;
}

export function entities(postgres: boolean) {
  const date = postgres ? 'timestamptz' : 'datetime';
  return [
    new EntitySchema<RuleRow>({
      name: 'WebRule', tableName: 'web_rules',
      columns: {
        id: { type: String, length: 36, primary: true },
        deviceId: { type: String, length: 64 },
        name: { type: String, length: 60 },
        enabled: { type: Boolean },
        condition: { type: 'text' },
        action: { type: 'text' },
        cooldownSeconds: { type: Number },
        maxPerHour: { type: Number },
        version: { type: Number },
        lastRunAt: { type: date, nullable: true },
        lastResult: { type: String, length: 16, nullable: true },
        lastDetail: { type: String, length: 240, nullable: true },
        createdBy: { type: String, length: 64, nullable: true },
        createdAt: { type: date },
        updatedAt: { type: date },
      },
      indices: [{ name: 'IDX_web_rules_device', columns: ['deviceId'] }],
    }),
    new EntitySchema<RuleRunRow>({
      name: 'WebRuleRun', tableName: 'web_rule_runs',
      columns: {
        id: { type: String, length: 120, primary: true },
        ruleId: { type: String, length: 36 },
        deviceId: { type: String, length: 64 },
        trigger: { type: String, length: 240 },
        triggeredAt: { type: date },
        finishedAt: { type: date, nullable: true },
        result: { type: String, length: 16 },
        detail: { type: String, length: 240, nullable: true },
        ledConfirmed: { type: Boolean, nullable: true },
      },
      indices: [
        { name: 'IDX_web_rule_runs_device_time', columns: ['deviceId', 'triggeredAt'] },
        { name: 'IDX_web_rule_runs_rule_time', columns: ['ruleId', 'triggeredAt'] },
      ],
    }),
  ];
}
