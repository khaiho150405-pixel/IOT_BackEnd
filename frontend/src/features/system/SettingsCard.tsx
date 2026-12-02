import { useState } from 'react';
import type { FormEvent } from 'react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Button, StatusBadge, formatDateTime } from '../../ui';
import type { Draft } from './format';
import { PROVIDER_LABELS, confidenceText, fallbackLabel, fromDraft, sameValues, toDraft, voiceLabel } from './format';
import type { Effective, ProviderChoice, SettingsView } from './types';

/** Giá trị máy chủ đang dùng cho lượt kế tiếp (sau khi lưu, đọc lại từ phản hồi của máy chủ). */
function EffectiveValues({ view, live }: { view: SettingsView; live?: LiveStatus }) {
  const { values } = view;
  // Số đo mới nhất (đọc lại mỗi 5 giây) thắng bản đọc lúc mở trang, khi cùng phiên bản cài đặt.
  const current = live && live.version === view.version ? live : undefined;
  const effective = current?.effective ?? view.effective;
  const voiceNote = current ? current.voiceNote : view.voiceNote;
  return (
    <div className="sys-effective stack" data-testid="settings-effective" aria-labelledby="settings-effective-title">
      <h4 id="settings-effective-title">
        Đang có hiệu lực{' '}
        <span className="muted">
          {view.saved ? `(phiên bản ${view.version}, lưu lúc ${formatDateTime(view.updatedAt)})` : '(theo cấu hình máy chủ, chưa lưu trên web)'}
        </span>
      </h4>
      <dl className="sys-pairs">
        <div><dt>Bộ não</dt><dd data-testid="effective-provider-choice">{PROVIDER_LABELS[values.provider]}</dd></div>
        <div><dt>Dự phòng</dt><dd>{values.fallbackEnabled ? 'Bật' : 'Tắt'}</dd></div>
        <div><dt>Gọi tên</dt><dd data-testid="effective-wake">{values.wakeWordEnabled ? `Bật: ${values.wakeNames.join(', ')}` : `Tắt (tên: ${values.wakeNames.join(', ')})`}</dd></div>
        <div><dt>Giọng đọc</dt><dd>{voiceLabel(view)}</dd></div>
        <div><dt>Ngưỡng tin cậy</dt><dd>{confidenceText(view)}</dd></div>
      </dl>
      <p>Lượt kế tiếp dùng: <strong data-testid="settings-provider" data-provider={effective.provider}>{effective.label}</strong></p>
      {effective.reason && <p className="sys-reason" data-testid="settings-reason"><span aria-hidden="true">! </span>{effective.reason}</p>}
      {effective.gemini.reason && effective.gemini.reason !== effective.reason && (
        <p className="muted" data-testid="gemini-reason">Gemini: {effective.gemini.reason}</p>
      )}
      {voiceNote && <p className="sys-reason" data-testid="voice-note"><span aria-hidden="true">! </span>{voiceNote}</p>}
    </div>
  );
}

function Switch({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange(value: boolean): void; testId: string }) {
  return (
    <Button role="switch" aria-checked={checked} variant={checked ? 'primary' : 'secondary'} block data-testid={testId}
      className="sys-switch" onClick={() => onChange(!checked)}>
      <span>{label}</span><strong>{checked ? 'Bật' : 'Tắt'}</strong>
    </Button>
  );
}

/** Phần "đang dùng" lấy từ GET /system/metrics (cập nhật liên tục). */
export interface LiveStatus { version: number; effective: Effective; voiceNote: string | null }

interface Props {
  view: SettingsView;
  live?: LiveStatus;
  /** Máy chủ trả về cài đặt mới sau khi lưu. */
  onSaved(view: SettingsView): void;
  /** Phiên bản đã cũ (409): tải lại giá trị mới. */
  onConflict(): void;
}

/**
 * Form cài đặt trợ lý. Gửi kèm phiên bản đang xem; lưu xong hiện đúng giá trị máy chủ trả về.
 */
export function SettingsCard({ view, live, onSaved, onConflict }: Props) {
  const http = useHttp();
  const command = useCommand<SettingsView>(http);
  // Bản nháp gắn với phiên bản đang xem: lưu xong hoặc tải lại (phiên bản đổi) thì lấy lại giá trị máy chủ.
  const [edit, setEdit] = useState(() => ({ version: view.version, draft: toDraft(view.values) }));
  if (edit.version !== view.version) setEdit({ version: view.version, draft: toDraft(view.values) });
  const draft = edit.version === view.version ? edit.draft : toDraft(view.values);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setEdit(previous => ({ ...previous, draft: { ...previous.draft, ...patch } }));
  const voices = view.options.voices[draft.provider];
  const range = view.options.asrMinConfidence;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = fromDraft(draft, view);
    if ('error' in parsed) { setProblem(parsed.error); return; }
    setProblem(null);
    const result = await command.run({
      method: 'PATCH', path: '/api/assistant/settings', body: { version: view.version, ...parsed.values },
      // Mất phản hồi: đọc lại, đã lên phiên bản mới với đúng giá trị này thì coi như đã lưu.
      reconcile: async () => {
        const now = await http.get<SettingsView>('/api/assistant/settings');
        return now.version > view.version && sameValues(now.values, parsed.values);
      },
    });
    if (result.state === 'confirmed' && result.data) onSaved(result.data);
    else if (result.state === 'confirmed' || result.error?.code === 'VERSION_CONFLICT') onConflict();
  };

  const failed = command.state === 'failed' && command.error;
  return (
    <section className="card stack" aria-labelledby="settings-title">
      <h3 id="settings-title">Cài đặt trợ lý</h3>
      <EffectiveValues view={view} live={live} />
      <form className="stack" onSubmit={event => { void submit(event); }} aria-label="Đổi cài đặt trợ lý" noValidate>
        <div className="field">
          <label htmlFor="sys-provider">Bộ não trợ lý</label>
          <select id="sys-provider" className="input" value={draft.provider}
            onChange={event => {
              const provider = event.target.value as ProviderChoice;
              set({ provider, voice: view.options.voices[provider].some(v => v.id === draft.voice) ? draft.voice : '' });
            }}>
            {(Object.keys(PROVIDER_LABELS) as ProviderChoice[]).map(id => <option key={id} value={id}>{PROVIDER_LABELS[id]}</option>)}
          </select>
        </div>
        <Switch testId="settings-fallback" label={fallbackLabel(draft.provider)} checked={draft.fallbackEnabled} onChange={fallbackEnabled => set({ fallbackEnabled })} />
        <Switch testId="settings-wake" label="Phải gọi tên trước khi ra lệnh bằng giọng nói" checked={draft.wakeWordEnabled}
          onChange={wakeWordEnabled => set({ wakeWordEnabled })} />
        <div className="field">
          <label htmlFor="sys-names">Tên gọi để đánh thức</label>
          <input id="sys-names" className="input" value={draft.names} maxLength={100} autoComplete="off"
            aria-describedby="sys-names-hint" onChange={event => set({ names: event.target.value })} />
          <small id="sys-names-hint" className="muted">Cách nhau bằng dấu phẩy, tối đa {view.options.maxWakeNames} tên. Ví dụ: trợ lý, bông.</small>
        </div>
        <div className="field">
          <label htmlFor="sys-voice">Giọng đọc</label>
          <select id="sys-voice" className="input" value={draft.voice} onChange={event => set({ voice: event.target.value })}>
            {voices.map(voice => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sys-confidence">Ngưỡng tin cậy nhận dạng (%)</label>
          <input id="sys-confidence" className="input" type="number" inputMode="numeric" step={1}
            min={Math.round(range.min * 100)} max={Math.round(range.max * 100)} value={draft.confidence}
            placeholder={`Mặc định ${Math.round(range.default * 100)}`} aria-describedby="sys-confidence-hint"
            onChange={event => set({ confidence: event.target.value })} />
          <small id="sys-confidence-hint" className="muted">
            Câu nghe được có độ tin cậy dưới ngưỡng thì trợ lý hỏi lại thay vì đoán. Để trống là dùng mặc định.
          </small>
        </div>
        {problem && <p className="error-text" role="alert">{problem}</p>}
        {failed && <p className="error-text" role="alert">{command.error!.userMessage}</p>}
        {command.state === 'unconfirmed' && <p role="alert">Chưa rõ đã lưu chưa: tải lại trang để xem giá trị đang có hiệu lực.</p>}
        <div className="row">
          <Button type="submit" variant="primary" data-testid="settings-save" disabled={command.state === 'sending'}>
            {command.state === 'sending' ? 'Đang lưu…' : 'Lưu cài đặt'}
          </Button>
          {command.state && <StatusBadge kind={command.state} testId="settings-state" />}
        </div>
        <p className="muted">Lượt đang chạy giữ cài đặt lúc nó bắt đầu; cài đặt mới áp dụng từ lượt kế tiếp. Khóa Gemini chỉ đặt trên máy chủ.</p>
      </form>
    </section>
  );
}
