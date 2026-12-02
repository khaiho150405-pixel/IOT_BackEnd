import { useState } from 'react';
import type { FormEvent } from 'react';
import { useConnection, useHttp } from '../../api/services';
import type { DeviceView } from '../../api/types';
import { useCommand } from '../../api/useCommand';
import { Button } from '../../ui';
import { CommandStatus } from './CommandStatus';
import { ConversationLinkSlot } from './ConversationLinkSlot';
import type { TextResult } from './ConversationLinkSlot';
import { controlLock } from './lock';

const MAX_CHARS = 400;

/** Typed command: the same path as a spoken one, without speech recognition. */
export function TextCommand({ device }: { device: DeviceView }) {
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
    <section className="card stack" aria-labelledby="text-title">
      <h2 id="text-title">Gõ lệnh</h2>
      <form className="stack" onSubmit={e => { void submit(e); }}>
        <div className="field">
          <label htmlFor="text-input">Câu lệnh cho trợ lý</label>
          <input
            id="text-input" data-testid="text-input" className="input" value={text} autoComplete="off" enterKeyHint="send"
            placeholder="Ví dụ: bật đèn" disabled={!!lock} onChange={e => setText(e.target.value)} aria-describedby="text-count"
          />
          <span id="text-count" className={length > MAX_CHARS ? 'error-text' : 'muted'}>{length}/{MAX_CHARS} ký tự</span>
        </div>
        <Button type="submit" data-testid="text-send" variant="primary" disabled={invalid || !!lock || sending}>
          {sending ? 'Đang gửi…' : 'Gửi lệnh'}
        </Button>
      </form>
      {lock && <p className="muted" data-testid="text-lock">{lock}</p>}
      <CommandStatus state={command.state} error={command.error} testId="text-state" what="câu lệnh" />
      {result && (
        <div className="stack" data-testid="text-result" aria-live="polite">
          <p><span className="muted">Bạn:</span> {result.transcript}</p>
          <p><span className="muted">Trợ lý:</span> <strong>{result.reply}</strong></p>
          <ConversationLinkSlot result={result} />
        </div>
      )}
    </section>
  );
}
