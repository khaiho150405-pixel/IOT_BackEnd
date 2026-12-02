import { useState } from 'react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Button } from '../../ui';
import { CommandStatus } from '../control/CommandStatus';
import type { RuleAction, RuleCondition } from './data';
import { actionProblem, conditionProblem, ruleSentence } from './describe';

const STEPS = ['Chọn điều kiện', 'Chọn hành động', 'Xem trước'];
const WEEKDAYS = [
  { day: 1, short: 'T2', long: 'Thứ Hai' }, { day: 2, short: 'T3', long: 'Thứ Ba' }, { day: 3, short: 'T4', long: 'Thứ Tư' },
  { day: 4, short: 'T5', long: 'Thứ Năm' }, { day: 5, short: 'T6', long: 'Thứ Sáu' }, { day: 6, short: 'T7', long: 'Thứ Bảy' },
  { day: 0, short: 'CN', long: 'Chủ nhật' },
];

/** The sample from PLAN LU: turn the light on when the humidity stays above the limit long enough. */
export const SAMPLE: { condition: RuleCondition; action: RuleAction } = {
  condition: { type: 'sensor', quantity: 'humidity', operator: '>', threshold: 85, holdSeconds: 60 },
  action: { type: 'led', enabled: true },
};

const CONDITIONS: Record<RuleCondition['type'], { label: string; initial: RuleCondition }> = {
  sensor: { label: 'Cảm biến vượt ngưỡng', initial: SAMPLE.condition },
  time: { label: 'Đến giờ', initial: { type: 'time', time: '22:00', days: [] } },
  presence: { label: 'ESP32 mất / có kết nối', initial: { type: 'presence', to: 'offline' } },
};
const ACTIONS: Record<RuleAction['type'], { label: string; initial: RuleAction }> = {
  led: { label: 'Bật / tắt đèn', initial: SAMPLE.action },
  speak: { label: 'ESP32 nói một câu', initial: { type: 'speak', text: '' } },
  notify: { label: 'Gửi thông báo', initial: { type: 'notify', message: '' } },
};

function Choice({ name, value, checked, label, onChange }: { name: string; value: string; checked: boolean; label: string; onChange(): void }) {
  return (
    <Button role="radio" aria-checked={checked} data-testid={`${name}-${value}`} variant={checked ? 'primary' : 'secondary'} block onClick={onChange}>
      {label}
    </Button>
  );
}

function ConditionFields({ value, onChange }: { value: RuleCondition; onChange(next: RuleCondition): void }) {
  if (value.type === 'sensor') {
    return (
      <div className="rule-fields">
        <div className="field">
          <label htmlFor="rule-quantity">Đại lượng</label>
          <select id="rule-quantity" className="input" value={value.quantity} onChange={e => onChange({ ...value, quantity: e.target.value as 'temperature' | 'humidity' })}>
            <option value="humidity">Độ ẩm (%)</option>
            <option value="temperature">Nhiệt độ (°C)</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="rule-operator">So sánh</label>
          <select id="rule-operator" className="input" value={value.operator} onChange={e => onChange({ ...value, operator: e.target.value as '>' | '<' })}>
            <option value=">">Vượt (lớn hơn)</option>
            <option value="<">Dưới (nhỏ hơn)</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="rule-threshold">Ngưỡng</label>
          <input id="rule-threshold" className="input" type="number" inputMode="decimal" step="0.5" value={Number.isFinite(value.threshold) ? value.threshold : ''}
            onChange={e => onChange({ ...value, threshold: e.target.value === '' ? NaN : Number(e.target.value) })} />
        </div>
        <div className="field">
          <label htmlFor="rule-hold">Giữ liên tục (giây)</label>
          <input id="rule-hold" className="input" type="number" inputMode="numeric" min={0} max={3600} value={Number.isFinite(value.holdSeconds) ? value.holdSeconds : ''}
            onChange={e => onChange({ ...value, holdSeconds: e.target.value === '' ? NaN : Number(e.target.value) })} />
        </div>
      </div>
    );
  }
  if (value.type === 'time') {
    const toggle = (day: number) => onChange({ ...value, days: value.days.includes(day) ? value.days.filter(d => d !== day) : [...value.days, day] });
    return (
      <div className="stack">
        <div className="field">
          <label htmlFor="rule-time">Giờ (giờ Việt Nam)</label>
          <input id="rule-time" className="input" type="time" value={value.time} onChange={e => onChange({ ...value, time: e.target.value })} />
        </div>
        <p className="muted">Chọn các thứ; không chọn thứ nào là mỗi ngày.</p>
        <div className="rule-days" role="group" aria-label="Các thứ trong tuần">
          {WEEKDAYS.map(w => (
            <Button key={w.day} aria-pressed={value.days.includes(w.day)} aria-label={w.long}
              variant={value.days.includes(w.day) ? 'primary' : 'secondary'} onClick={() => toggle(w.day)}>{w.short}</Button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="field">
      <label htmlFor="rule-presence">Khi</label>
      <select id="rule-presence" className="input" value={value.to} onChange={e => onChange({ type: 'presence', to: e.target.value as 'online' | 'offline' })}>
        <option value="offline">ESP32 mất kết nối</option>
        <option value="online">ESP32 kết nối lại</option>
      </select>
    </div>
  );
}

function ActionFields({ value, onChange }: { value: RuleAction; onChange(next: RuleAction): void }) {
  if (value.type === 'led') {
    return (
      <div className="field">
        <label htmlFor="rule-led">Đèn</label>
        <select id="rule-led" className="input" value={value.enabled ? 'on' : 'off'} onChange={e => onChange({ type: 'led', enabled: e.target.value === 'on' })}>
          <option value="on">Bật đèn</option>
          <option value="off">Tắt đèn</option>
        </select>
      </div>
    );
  }
  const speak = value.type === 'speak';
  return (
    <div className="field">
      <label htmlFor="rule-text">{speak ? 'Câu ESP32 sẽ nói' : 'Nội dung thông báo'}</label>
      <input id="rule-text" className="input" maxLength={200} value={speak ? value.text : value.message}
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
    <section className="card stack" aria-labelledby="rule-wizard-title">
      <h2 id="rule-wizard-title">Luật mới</h2>
      <ol className="rule-steps" aria-label="Các bước">
        {STEPS.map((label, i) => <li key={label} aria-current={i === step ? 'step' : undefined}>{i + 1}. {label}</li>)}
      </ol>
      {step === 0 && (
        <Button variant="secondary" block data-testid="rule-sample" onClick={useSample}>Dùng mẫu: bật đèn khi độ ẩm vượt ngưỡng đủ lâu</Button>
      )}
      {step === 0 && (
        <div className="stack">
          <div className="rule-choices" role="radiogroup" aria-label="Loại điều kiện">
            {(Object.keys(CONDITIONS) as Array<RuleCondition['type']>).map(type => (
              <Choice key={type} name="rule-condition" value={type} checked={condition.type === type} label={CONDITIONS[type].label}
                onChange={() => setCondition(condition.type === type ? condition : CONDITIONS[type].initial)} />
            ))}
          </div>
          <ConditionFields value={condition} onChange={setCondition} />
        </div>
      )}
      {step === 1 && (
        <div className="stack">
          <div className="rule-choices" role="radiogroup" aria-label="Loại hành động">
            {(Object.keys(ACTIONS) as Array<RuleAction['type']>).map(type => (
              <Choice key={type} name="rule-action" value={type} checked={action.type === type} label={ACTIONS[type].label}
                onChange={() => setAction(action.type === type ? action : ACTIONS[type].initial)} />
            ))}
          </div>
          <ActionFields value={action} onChange={setAction} />
        </div>
      )}
      {step === 2 && (
        <div className="stack">
          <div className="rule-preview" data-testid="rule-preview" aria-live="polite">
            {conditionIssue || actionIssue ? <p className="error-text">{conditionIssue ?? actionIssue}</p> : (
              <p><strong>{ruleSentence(condition, action)}</strong><br />
                <span className="muted">Chỉ chạy khi điều kiện chuyển sang đúng; sau mỗi lần chạy chờ {cooldown} giây, tối đa 6 lần mỗi giờ. Máy chủ chạy luật cả khi đã đóng trang.</span></p>
            )}
          </div>
          <div className="field">
            <label htmlFor="rule-cooldown">Thời gian chờ giữa hai lần chạy (giây)</label>
            <input id="rule-cooldown" className="input" type="number" inputMode="numeric" min={0} max={86400} value={cooldown}
              onChange={e => setCooldown(Math.max(0, Math.min(86400, Math.round(Number(e.target.value) || 0))))} />
          </div>
          {full && <p className="error-text">Thiết bị đã có đủ số luật tối đa. Xóa bớt rồi thêm.</p>}
          <Button type="button" variant="primary" block data-testid="rule-save" onClick={() => { void submit(); }}
            disabled={!!conditionIssue || !!actionIssue || !!lock || full || save.state === 'sending'}>
            {save.state === 'sending' ? 'Đang lưu…' : 'Lưu luật'}
          </Button>
          <CommandStatus state={save.state} error={save.error} testId="rule-save-state" what="lệnh lưu luật" />
        </div>
      )}
      {blocked && <p className="error-text" role="status">{blocked}</p>}
      <div className="rule-nav">
        <Button disabled={step === 0} onClick={() => setStep(s => Math.max(0, s - 1))}>Quay lại</Button>
        <Button variant={step < 2 ? 'primary' : 'secondary'} data-testid="rule-next" disabled={step === 2 || !!blocked} onClick={() => setStep(s => Math.min(2, s + 1))}>Tiếp</Button>
      </div>
    </section>
  );
}
