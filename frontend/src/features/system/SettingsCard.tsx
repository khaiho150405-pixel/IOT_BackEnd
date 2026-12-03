import { useState } from 'react';
import type { FormEvent } from 'react';
import { CircleAlert, Save } from 'lucide-react';
import { useHttp } from '../../api/services';
import { useCommand } from '../../api/useCommand';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { NativeSelect } from '../../components/ui/native-select';
import { Switch } from '../../components/ui/switch';
import { StatusBadge, formatDateTime } from '../../ui';
import type { Draft } from './format';
import { PROVIDER_LABELS, confidenceText, effectiveLabel, fallbackLabel, fromDraft, sameValues, serviceReason, toDraft, voiceLabel } from './format';
import type { Effective, ProviderChoice, SettingsView } from './types';

/** Giá trị máy chủ đang dùng cho lượt kế tiếp (sau khi lưu, đọc lại từ phản hồi của máy chủ). */
function EffectiveValues({ view, live }: { view: SettingsView; live?: LiveStatus }) {
  const { values } = view;
  // Số đo mới nhất (đọc lại mỗi 5 giây) thắng bản đọc lúc mở trang, khi cùng phiên bản cài đặt.
  const current = live && live.version === view.version ? live : undefined;
  const effective = current?.effective ?? view.effective;
  const voiceNote = current ? current.voiceNote : view.voiceNote;
  return (
    <section className="grid min-w-0 content-start gap-3 rounded-lg border bg-muted p-4 text-sm" data-testid="settings-effective" aria-labelledby="settings-effective-title">
      <div className="grid gap-1">
        <h4 id="settings-effective-title">Đang có hiệu lực</h4>
        <p className="text-muted-foreground tabular-nums">
          {view.saved ? `Đã lưu phiên bản ${view.version} lúc ${formatDateTime(view.updatedAt)}` : 'Theo cấu hình máy chủ'}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-3 tabular-nums [&_dt]:text-muted-foreground [&_dd]:font-medium">
        <div><dt>Bộ não</dt><dd data-testid="effective-provider-choice">{PROVIDER_LABELS[values.provider]}</dd></div>
        <div><dt>Dự phòng</dt><dd>{values.fallbackEnabled ? 'Bật' : 'Tắt'}</dd></div>
        <div><dt>Gọi tên</dt><dd data-testid="effective-wake">{values.wakeWordEnabled ? `Bật: ${values.wakeNames.join(', ')}` : `Tắt (tên: ${values.wakeNames.join(', ')})`}</dd></div>
        <div><dt>Giọng đọc</dt><dd>{voiceLabel(view)}</dd></div>
        <div><dt>Ngưỡng tin cậy</dt><dd>{confidenceText(view)}</dd></div>
      </dl>
      <p className="border-t pt-3">Lượt kế tiếp dùng <strong data-testid="settings-provider" data-provider={effective.provider}>{effectiveLabel(effective)}</strong></p>
      {effective.reason && (
        <Alert role="note" variant="warning" data-testid="settings-reason">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{serviceReason(effective.reason)}</AlertDescription>
        </Alert>
      )}
      {effective.gemini.reason && effective.gemini.reason !== effective.reason && (
        <p className="text-muted-foreground" data-testid="gemini-reason">{effective.gemini.reason}</p>
      )}
      {voiceNote && (
        <Alert role="note" variant="warning" data-testid="voice-note">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{voiceNote}</AlertDescription>
        </Alert>
      )}
    </section>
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
    <section aria-labelledby="settings-title">
      <Card>
        <CardHeader><CardTitle><h3 id="settings-title">Cài đặt trợ lý</h3></CardTitle></CardHeader>
        <CardContent className="grid items-start gap-5 md:grid-cols-2">
          <EffectiveValues view={view} live={live} />
          <form className="grid min-w-0 gap-4" onSubmit={event => { void submit(event); }} aria-label="Đổi cài đặt trợ lý" noValidate>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="sys-provider">Bộ não trợ lý</Label>
              <NativeSelect id="sys-provider" value={draft.provider}
                onChange={event => {
                  const provider = event.target.value as ProviderChoice;
                  set({ provider, voice: view.options.voices[provider].some(v => v.id === draft.voice) ? draft.voice : '' });
                }}>
                {(Object.keys(PROVIDER_LABELS) as ProviderChoice[]).map(id => <option key={id} value={id}>{PROVIDER_LABELS[id]}</option>)}
              </NativeSelect>
            </div>
            <Switch data-testid="settings-fallback" checked={draft.fallbackEnabled} onCheckedChange={fallbackEnabled => set({ fallbackEnabled })}>
              {fallbackLabel(draft.provider)}
            </Switch>
            <Switch data-testid="settings-wake" checked={draft.wakeWordEnabled} onCheckedChange={wakeWordEnabled => set({ wakeWordEnabled })}>
              Phải gọi tên trước khi ra lệnh bằng giọng nói
            </Switch>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="sys-names">Tên gọi để đánh thức</Label>
              <Input id="sys-names" value={draft.names} maxLength={100} autoComplete="off"
                aria-describedby="sys-names-hint" onChange={event => set({ names: event.target.value })} />
              <p id="sys-names-hint" className="text-sm text-muted-foreground">Nhập tối đa {view.options.maxWakeNames} tên, cách nhau bằng dấu phẩy.</p>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="sys-voice">Giọng đọc</Label>
              <NativeSelect id="sys-voice" value={draft.voice} onChange={event => set({ voice: event.target.value })}>
                {voices.map(voice => <option key={voice.id} value={voice.id}>{voice.label}</option>)}
              </NativeSelect>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="sys-confidence">Ngưỡng tin cậy nhận dạng (%)</Label>
              <Input id="sys-confidence" type="number" inputMode="numeric" step={1}
                min={Math.round(range.min * 100)} max={Math.round(range.max * 100)} value={draft.confidence}
                placeholder={`Mặc định ${Math.round(range.default * 100)}`} aria-describedby="sys-confidence-hint"
                onChange={event => set({ confidence: event.target.value })} />
              <p id="sys-confidence-hint" className="text-sm text-muted-foreground">
                Khi độ tin cậy dưới ngưỡng, trợ lý sẽ hỏi lại. Để trống để dùng mức mặc định.
              </p>
            </div>
            {problem && <FormNotice>{problem}</FormNotice>}
            {failed && <FormNotice>{failed.userMessage}</FormNotice>}
            {command.state === 'unconfirmed' && <FormNotice warning>Chưa rõ đã lưu thành công. Tải lại trang để xem cài đặt đang có hiệu lực.</FormNotice>}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" data-testid="settings-save" disabled={command.state === 'sending'}>
                <Save aria-hidden="true" strokeWidth={1.75} />
                {command.state === 'sending' ? 'Đang lưu…' : 'Lưu cài đặt'}
              </Button>
              {command.state && <StatusBadge kind={command.state} testId="settings-state" />}
            </div>
            <p className="text-sm text-muted-foreground">Cài đặt mới áp dụng từ lượt kế tiếp. Khóa Gemini được cấu hình trên máy chủ.</p>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}

function FormNotice({ children, warning = false }: { children: string; warning?: boolean }) {
  return (
    <Alert variant={warning ? 'warning' : 'destructive'}>
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
