import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ArrowLeft, ArrowRight, Bell, ClipboardCheck, Clock3, GitBranchPlus, Lightbulb, Mic, Thermometer, WandSparkles, Wifi } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { NativeSelect } from '../../components/ui/native-select';
import { cn } from '../../lib/utils';
import { CommandFeedback } from '../schedules/CommandFeedback';
import { WEEKDAYS } from '../schedules/time';
import type { RuleAction, RuleCondition } from './data';
import { actionProblem, conditionProblem, ruleSentence } from './describe';

const STEPS = ['Chọn điều kiện', 'Chọn hành động', 'Xem trước'];

/** The sample from PLAN LU: turn the light on when the humidity stays above the limit long enough. */
export const SAMPLE: { condition: RuleCondition; action: RuleAction } = {
  condition: { type: 'sensor', quantity: 'humidity', operator: '>', threshold: 85, holdSeconds: 60 },
  action: { type: 'led', enabled: true },
};

const CONDITIONS: Record<RuleCondition['type'], { label: string; Icon: LucideIcon; initial: RuleCondition }> = {
  sensor: { label: 'Cảm biến vượt ngưỡng', Icon: Thermometer, initial: SAMPLE.condition },
  time: { label: 'Đến giờ', Icon: Clock3, initial: { type: 'time', time: '22:00', days: [] } },
  presence: { label: 'ESP32 mất / có kết nối', Icon: Wifi, initial: { type: 'presence', to: 'offline' } },
};
const ACTIONS: Record<RuleAction['type'], { label: string; Icon: LucideIcon; initial: RuleAction }> = {
  led: { label: 'Bật / tắt đèn', Icon: Lightbulb, initial: SAMPLE.action },
  speak: { label: 'ESP32 nói một câu', Icon: Mic, initial: { type: 'speak', text: '' } },
  notify: { label: 'Gửi thông báo', Icon: Bell, initial: { type: 'notify', message: '' } },
};

function moveChoice(event: KeyboardEvent<HTMLDivElement>) {
  const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1
    : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
  if (!delta) return;
  const choices = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]')];
  const selected = choices.findIndex(choice => choice === event.target);
  if (selected < 0) return;
  event.preventDefault();
  const next = choices[(selected + delta + choices.length) % choices.length];
  next?.focus();
  next?.click();
}

function Choice({ name, value, checked, label, Icon, onChange }: {
  name: string;
  value: string;
  checked: boolean;
  label: string;
  Icon: LucideIcon;
  onChange(): void;
}) {
  return (
    <Button type="button" role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} data-testid={`${name}-${value}`}
      variant="outline" className="h-auto w-full justify-start text-start aria-checked:border-primary aria-checked:bg-accent aria-checked:text-accent-foreground" onClick={onChange}>
      <Icon aria-hidden="true" />
      {label}
    </Button>
  );
}

function ConditionFields({ value, onChange }: { value: RuleCondition; onChange(next: RuleCondition): void }) {
  if (value.type === 'sensor') {
    return (
      <div className="grid min-w-0 gap-3 @min-[280px]:grid-cols-2">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="rule-quantity">Đại lượng</Label>
          <NativeSelect id="rule-quantity" value={value.quantity} onChange={e => onChange({ ...value, quantity: e.target.value as 'temperature' | 'humidity' })}>
            <option value="humidity">Độ ẩm (%)</option>
            <option value="temperature">Nhiệt độ (°C)</option>
          </NativeSelect>
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="rule-operator">So sánh</Label>
          <NativeSelect id="rule-operator" value={value.operator} onChange={e => onChange({ ...value, operator: e.target.value as '>' | '<' })}>
            <option value=">">Vượt (lớn hơn)</option>
            <option value="<">Dưới (nhỏ hơn)</option>
          </NativeSelect>
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="rule-threshold">Ngưỡng</Label>
          <Input id="rule-threshold" type="number" inputMode="decimal" step="0.5" value={Number.isFinite(value.threshold) ? value.threshold : ''}
            onChange={e => onChange({ ...value, threshold: e.target.value === '' ? NaN : Number(e.target.value) })} />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="rule-hold">Giữ liên tục (giây)</Label>
          <Input id="rule-hold" type="number" inputMode="numeric" min={0} max={3600} value={Number.isFinite(value.holdSeconds) ? value.holdSeconds : ''}
            onChange={e => onChange({ ...value, holdSeconds: e.target.value === '' ? NaN : Number(e.target.value) })} />
        </div>
      </div>
    );
  }
  if (value.type === 'time') {
    const toggle = (day: number) => onChange({ ...value, days: value.days.includes(day) ? value.days.filter(d => d !== day) : [...value.days, day] });
    return (
      <div className="grid gap-4">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="rule-time">Giờ (giờ Việt Nam)</Label>
          <Input id="rule-time" type="time" value={value.time} onChange={e => onChange({ ...value, time: e.target.value })} />
        </div>
        <p className="text-sm text-muted-foreground">Chọn các thứ; không chọn thứ nào là mỗi ngày.</p>
        <div className="grid grid-cols-4 gap-2 @min-[380px]:grid-cols-7" role="group" aria-label="Các thứ trong tuần">
          {WEEKDAYS.map(w => (
            <Button key={w.day} type="button" className="px-1" aria-pressed={value.days.includes(w.day)} aria-label={w.long}
              variant={value.days.includes(w.day) ? 'default' : 'outline'} onClick={() => toggle(w.day)}>{w.short}</Button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor="rule-presence">Khi</Label>
      <NativeSelect id="rule-presence" value={value.to} onChange={e => onChange({ type: 'presence', to: e.target.value as 'online' | 'offline' })}>
        <option value="offline">ESP32 mất kết nối</option>
        <option value="online">ESP32 kết nối lại</option>
      </NativeSelect>
    </div>
  );
}

function ActionFields({ value, onChange }: { value: RuleAction; onChange(next: RuleAction): void }) {
  if (value.type === 'led') {
    return (
      <div className="grid min-w-0 gap-1.5">
        <Label htmlFor="rule-led">Đèn</Label>
        <NativeSelect id="rule-led" value={value.enabled ? 'on' : 'off'} onChange={e => onChange({ type: 'led', enabled: e.target.value === 'on' })}>
          <option value="on">Bật đèn</option>
          <option value="off">Tắt đèn</option>
        </NativeSelect>
      </div>
    );
  }
  const speak = value.type === 'speak';
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor="rule-text">{speak ? 'Câu ESP32 sẽ nói' : 'Nội dung thông báo'}</Label>
      <Input id="rule-text" maxLength={200} value={speak ? value.text : value.message}
        onChange={e => onChange(speak ? { type: 'speak', text: e.target.value } : { type: 'notify', message: e.target.value })} />
    </div>
  );
}

interface Props {
  deviceId: string;
  lock: string | null;
  full: boolean;
  onSaved(): void;
}

/** New rule in three steps: condition → action → preview (what will happen, then save). */
export function RuleWizard({ deviceId, lock, full, onSaved }: Props) {
  const http = useHttp();
  const save = useCommand(http);
  const [step, setStep] = useState(0);
  const [condition, setCondition] = useState<RuleCondition>(SAMPLE.condition);
  const [action, setAction] = useState<RuleAction>(SAMPLE.action);
  const [cooldown, setCooldown] = useState(300);

  const conditionIssue = conditionProblem(condition);
  const actionIssue = actionProblem(action);
  const body = {
    condition: condition.type === 'time' ? { ...condition, days: [...condition.days].sort((a, b) => a - b) } : condition,
    action: action.type === 'speak' ? { ...action, text: action.text.trim() } : action.type === 'notify' ? { ...action, message: action.message.trim() } : action,
    cooldownSeconds: cooldown,
  };
  // One Idempotency-Key per draft: a double click or a retry replays the first answer.
  const signature = JSON.stringify(body);
  const [draft, setDraft] = useState(() => ({ signature, key: crypto.randomUUID() }));
  if (draft.signature !== signature) setDraft({ signature, key: crypto.randomUUID() });

  const useSample = () => { setCondition(SAMPLE.condition); setAction(SAMPLE.action); setCooldown(300); save.reset(); setStep(2); };
  const submit = async () => {
    if (conditionIssue || actionIssue || lock || full) return;
    const done = await save.run({ path: `/api/devices/${encodeURIComponent(deviceId)}/rules`, body, key: draft.key });
    if (done.state === 'confirmed') { setStep(0); onSaved(); }
  };
  const blocked = step === 0 ? conditionIssue : step === 1 ? actionIssue : null;

  return (
    <Card role="region" className="min-w-0" aria-labelledby="rule-wizard-title">
      <CardHeader>
        <h3 id="rule-wizard-title" className="flex items-center gap-2">
          <GitBranchPlus aria-hidden="true" className="size-[18px] text-accent-foreground" strokeWidth={1.75} />
          Luật mới
        </h3>
      </CardHeader>
      <CardContent className="@container grid gap-4">
        <ol className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1 text-center text-xs" role="list" aria-label="Các bước">
          {STEPS.map((label, i) => (
            <li key={label} aria-current={i === step ? 'step' : undefined}
              className={cn('grid min-h-9 place-content-center rounded-md px-1.5 py-1 text-muted-foreground',
                i === step && 'bg-card font-semibold text-accent-foreground shadow-xs')}>
              {i + 1}. {label}
            </li>
          ))}
        </ol>
        {step === 0 && (
          <div className="grid gap-4">
            <Button type="button" variant="outline" className="h-auto w-full justify-start text-start" data-testid="rule-sample" onClick={useSample}>
              <WandSparkles aria-hidden="true" />
              Dùng mẫu: bật đèn khi độ ẩm vượt ngưỡng đủ lâu
            </Button>
            <div className="grid gap-2" role="radiogroup" aria-label="Loại điều kiện" onKeyDown={moveChoice}>
              {(Object.keys(CONDITIONS) as Array<RuleCondition['type']>).map(type => (
                <Choice key={type} name="rule-condition" value={type} checked={condition.type === type}
                  label={CONDITIONS[type].label} Icon={CONDITIONS[type].Icon}
                  onChange={() => setCondition(condition.type === type ? condition : CONDITIONS[type].initial)} />
              ))}
            </div>
            <ConditionFields value={condition} onChange={setCondition} />
          </div>
        )}
        {step === 1 && (
          <div className="grid gap-4">
            <div className="grid gap-2" role="radiogroup" aria-label="Loại hành động" onKeyDown={moveChoice}>
              {(Object.keys(ACTIONS) as Array<RuleAction['type']>).map(type => (
                <Choice key={type} name="rule-action" value={type} checked={action.type === type}
                  label={ACTIONS[type].label} Icon={ACTIONS[type].Icon}
                  onChange={() => setAction(action.type === type ? action : ACTIONS[type].initial)} />
              ))}
            </div>
            <ActionFields value={action} onChange={setAction} />
          </div>
        )}
        {step === 2 && (
          <div className="grid gap-4">
            <div className="flex items-start gap-2.5 rounded-lg bg-muted p-3 text-sm" data-testid="rule-preview" aria-live="polite">
              <ClipboardCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              {conditionIssue || actionIssue ? <p className="text-destructive">{conditionIssue ?? actionIssue}</p> : (
                <div className="grid gap-1">
                  <p className="font-semibold">{ruleSentence(condition, action)}</p>
                  <p className="text-muted-foreground">
                    Chỉ chạy khi điều kiện chuyển sang đúng. Sau mỗi lần chạy, chờ {cooldown} giây, tối đa 6 lần mỗi giờ.{' '}
                    Máy chủ chạy luật cả khi đã đóng trang.
                  </p>
                </div>
              )}
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="rule-cooldown">Thời gian chờ giữa hai lần chạy (giây)</Label>
              <Input id="rule-cooldown" type="number" inputMode="numeric" min={0} max={86400} value={cooldown}
                onChange={e => setCooldown(Math.max(0, Math.min(86400, Math.round(Number(e.target.value) || 0))))} />
            </div>
            {full && <p className="text-sm text-destructive">Thiết bị đã có đủ số luật tối đa. Xóa bớt rồi thêm.</p>}
          </div>
        )}
        {blocked && <p className="text-sm text-destructive" role="status">{blocked}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" disabled={step === 0 || save.state === 'sending'} onClick={() => setStep(s => Math.max(0, s - 1))}>
            <ArrowLeft aria-hidden="true" />Quay lại
          </Button>
          {step < 2 ? (
            <Button type="button" data-testid="rule-next" disabled={!!blocked} onClick={() => setStep(s => Math.min(2, s + 1))}>
              Tiếp<ArrowRight aria-hidden="true" />
            </Button>
          ) : (
            <Button type="button" data-testid="rule-save" onClick={() => { void submit(); }}
              disabled={!!conditionIssue || !!actionIssue || !!lock || full || save.state === 'sending'}>
              {save.state === 'sending' ? 'Đang lưu…' : 'Lưu luật'}
            </Button>
          )}
        </div>
        {step === 2 && <CommandFeedback state={save.state} error={save.error} testId="rule-save-state" what="lệnh lưu luật" />}
      </CardContent>
    </Card>
  );
}
