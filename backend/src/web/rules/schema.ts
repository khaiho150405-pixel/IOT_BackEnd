import { z } from 'zod';

/**
 * One condition → one action per rule (SPEC 9.3). Only the declared kinds and parameters are
 * accepted: every object is strict, so an unknown field is a 400, never stored.
 */
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const text = (max: number) => z.string().trim().min(1, 'Không được để trống.').max(max, `Tối đa ${max} ký tự.`);

export const SensorCondition = z.object({
  type: z.literal('sensor'),
  quantity: z.enum(['temperature', 'humidity']),
  operator: z.enum(['>', '<']),
  threshold: z.number().finite(),
  /** The value must stay on that side this long before the rule runs. */
  holdSeconds: z.number().int().min(0).max(3600),
}).strict().superRefine((c, ctx) => {
  const [min, max] = c.quantity === 'temperature' ? [-40, 80] : [0, 100];
  if (c.threshold < min || c.threshold > max)
    ctx.addIssue({ code: 'custom', path: ['threshold'], message: `Ngưỡng ${c.quantity === 'temperature' ? 'nhiệt độ' : 'độ ẩm'} phải từ ${min} đến ${max}.` });
});

export const TimeCondition = z.object({
  type: z.literal('time'),
  /** Local "HH:MM" in Asia/Ho_Chi_Minh. */
  time: z.string().regex(TIME, 'Giờ phải có dạng HH:MM.'),
  /** Weekdays 0 (Sunday) … 6; empty = every day. */
  days: z.array(z.number().int().min(0).max(6)).max(7).refine(days => new Set(days).size === days.length, 'Ngày lặp bị trùng.'),
}).strict();

export const PresenceCondition = z.object({
  type: z.literal('presence'),
  /** The gateway's own conclusion that the board went offline, or came back. */
  to: z.enum(['online', 'offline']),
}).strict();

export const Condition = z.discriminatedUnion('type', [SensorCondition, TimeCondition, PresenceCondition]);

export const LedAction = z.object({ type: z.literal('led'), enabled: z.boolean() }).strict();
export const SpeakAction = z.object({ type: z.literal('speak'), text: text(200) }).strict();
export const NotifyAction = z.object({ type: z.literal('notify'), message: text(200) }).strict();
export const Action = z.discriminatedUnion('type', [LedAction, SpeakAction, NotifyAction]);

export type RuleCondition = z.infer<typeof Condition>;
export type RuleAction = z.infer<typeof Action>;

export const DEFAULT_COOLDOWN_S = 300;
export const DEFAULT_MAX_PER_HOUR = 6;

export const RuleInput = z.object({
  name: z.string().trim().max(60, 'Tên tối đa 60 ký tự.').optional(),
  enabled: z.boolean().optional(),
  condition: Condition,
  action: Action,
  /** After a run, a new trigger within this time is skipped. */
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
  /** Runs per rolling hour; more are skipped. */
  maxPerHour: z.number().int().min(1).max(60).optional(),
}).strict();

export const RulePatch = RuleInput.partial().extend({ version: z.number().int() }).strict();

/** The first problem of a zod error, in Vietnamese, with the field path. */
export function firstProblem(error: z.ZodError): string {
  const issue = error.issues[0];
  const where = issue?.path?.length ? `${issue.path.join('.')}: ` : '';
  const message = issue?.code === 'unrecognized_keys' ? `trường không được phép (${(issue as { keys?: string[] }).keys?.join(', ')})` :
    issue?.code === 'invalid_union' || (issue?.code as string) === 'invalid_union_discriminator' ? 'loại không hỗ trợ' : issue?.message ?? 'không hợp lệ';
  return `Luật không hợp lệ: ${where}${message}`;
}

const DAY_NAMES = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const comma = (value: number) => String(value).replace('.', ',');

/** "Độ ẩm > 85 % liên tục 60 giây", "Lúc 22:30 (T2, T4)", "Khi ESP32 mất kết nối". */
export function describeCondition(c: RuleCondition): string {
  if (c.type === 'sensor') {
    const unit = c.quantity === 'temperature' ? '°C' : '%';
    return `${c.quantity === 'temperature' ? 'Nhiệt độ' : 'Độ ẩm'} ${c.operator} ${comma(c.threshold)} ${unit}` +
      (c.holdSeconds ? ` liên tục ${c.holdSeconds} giây` : '');
  }
  if (c.type === 'time') return `Lúc ${c.time}${c.days.length && c.days.length < 7 ? ` (${[...c.days].sort().map(d => DAY_NAMES[d]).join(', ')})` : ' mỗi ngày'}`;
  return c.to === 'offline' ? 'Khi ESP32 mất kết nối' : 'Khi ESP32 kết nối lại';
}

export function describeAction(a: RuleAction): string {
  if (a.type === 'led') return a.enabled ? 'Bật đèn' : 'Tắt đèn';
  if (a.type === 'speak') return `Nói: "${a.text}"`;
  return `Thông báo: "${a.message}"`;
}
