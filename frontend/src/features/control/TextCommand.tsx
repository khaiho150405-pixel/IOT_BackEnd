import { useState } from 'react';
import type { FormEvent } from 'react';
import { MessageSquareText, SendHorizontal } from 'lucide-react';
import { useConnection, useHttp } from '../../api/services';
import type { DeviceView } from '../../api/types';
import { useCommand } from '../../api/useCommand';
import { Button } from '../../ui';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { cn } from '../../lib/utils';
import { CommandStatus } from './CommandStatus';
import { ConversationLinkSlot } from './ConversationLinkSlot';
import type { TextResult } from './ConversationLinkSlot';
import { controlLock } from './lock';
import { SectionCard } from './SectionCard';

const MAX_CHARS = 400;

/** Typed command: the same path as a spoken one, without speech recognition. */
export function TextCommand({ device, className }: { device: DeviceView; className?: string }) {
  const http = useHttp();
  const connection = useConnection();
  const command = useCommand<TextResult>(http);
  const [text, setText] = useState('');
  const length = [...text].length;
  const sending = command.state === 'sending';
  const lock = sending ? null : controlLock(connection, device, 'chat');
  const result = command.state === 'confirmed' ? command.result?.data : undefined;
  const invalid = !text.trim() || length > MAX_CHARS;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (invalid || lock || sending) return;
    const done = await command.run({ path: `/api/devices/${encodeURIComponent(device.id)}/text`, body: { text: text.trim() } });
    if (done.state === 'confirmed') setText('');
  };

  return (
    <SectionCard titleId="text-title" title="Gõ lệnh" icon={MessageSquareText} className={className}
      description="Gõ câu như khi nói với trợ lý.">
      <form className="grid gap-3" onSubmit={e => { void submit(e); }}>
        <div className="grid gap-2">
          <Label htmlFor="text-input">Câu lệnh cho trợ lý</Label>
          <Input
            id="text-input" data-testid="text-input" value={text} autoComplete="off" enterKeyHint="send"
            placeholder="Ví dụ: bật đèn" disabled={!!lock} onChange={e => setText(e.target.value)} aria-describedby="text-count"
            aria-invalid={length > MAX_CHARS || undefined}
          />
        </div>
        {/* Counter and send button share one line, so this card is about as tall as Nhạc beside it (1280 bento). */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span id="text-count" className={cn('text-xs tabular-nums', length > MAX_CHARS ? 'font-medium text-destructive' : 'text-muted-foreground')}>
            {length}/{MAX_CHARS} ký tự
          </span>
          <Button type="submit" data-testid="text-send" variant="primary" className="min-w-32" disabled={invalid || !!lock || sending}>
            <SendHorizontal aria-hidden="true" />
            {sending ? 'Đang gửi…' : 'Gửi lệnh'}
          </Button>
        </div>
      </form>
      {lock && <p className="text-sm text-muted-foreground" data-testid="text-lock">{lock}</p>}
      <CommandStatus state={command.state} error={command.error} testId="text-state" what="câu lệnh" />
      {result && (
        <div className="grid gap-2 rounded-md bg-muted px-3 py-3 text-sm" data-testid="text-result" aria-live="polite">
          <p><span className="text-muted-foreground">Bạn:</span> {result.transcript}</p>
          <p><span className="text-muted-foreground">Trợ lý:</span> <strong>{result.reply}</strong></p>
          <ConversationLinkSlot result={result} />
        </div>
      )}
    </SectionCard>
  );
}
