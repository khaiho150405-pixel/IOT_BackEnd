import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { WebClock } from '../clock';

export type LiveEventType = 'conversation.created' | 'schedule.changed' | 'schedule.ran' |
  'alert.opened' | 'alert.closed' | 'rule.ran' | 'settings.changed' | 'log.line';
export const LIVE_EVENT_TYPES: readonly LiveEventType[] = ['conversation.created', 'schedule.changed', 'schedule.ran',
  'alert.opened', 'alert.closed', 'rule.ran', 'settings.changed', 'log.line'];

/** Small notice on the owner channel; the client reads the details through the API. */
export interface LiveEvent {
  type: LiveEventType;
  /** `<boot>-<seq>`: increases within one server run; a new run starts a new boot part. */
  eventId: string;
  /** null for events not tied to one device (settings). */
  deviceId: string | null;
  at: string;
  /** Id of the changed item (conversation, schedule, alert, rule), when there is one. */
  refId?: string;
}
export type LiveEventInput = Pick<LiveEvent, 'type' | 'deviceId' | 'refId'>;
export type LiveEventsPage =
  | { reset: false; events: LiveEvent[]; cursor: string | null }
  | { reset: true; events: []; cursor: string | null };

export const LIVE_BUFFER_SIZE = 500;

/** Events only the owner account receives (Nhật ký notices); every other event goes to all accounts. */
export const ownerEvent = (event: Pick<LiveEvent, 'type'>) => event.type === 'log.line';
export const canReceive = (event: Pick<LiveEvent, 'type'>, role: string | undefined) => !ownerEvent(event) || role === 'owner';

const seqOf = (eventId: string) => Number(eventId.slice(eventId.lastIndexOf('-') + 1));

/**
 * Ring buffer of the last 500 events with a cursor. Owner WebSocket clients get each event
 * as { type: 'event', event }; after a reconnect they fetch what they missed with
 * GET /api/live/events?after=<eventId>. A cursor from another server run or older than the
 * buffer answers { reset: true }: reload the snapshot, then continue from `cursor`.
 */
@Injectable()
export class LiveEvents {
  private readonly boot = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  private seq = 0;
  private buffer: LiveEvent[] = [];
  private listeners = new Set<(event: LiveEvent) => void>();

  constructor(@Optional() @Inject(WebClock) private readonly clock?: WebClock) {}

  publish(input: LiveEventInput): LiveEvent {
    if (!LIVE_EVENT_TYPES.includes(input.type)) throw new Error(`Unknown live event type ${input.type}`);
    const event: LiveEvent = { type: input.type, eventId: `${this.boot}-${++this.seq}`, deviceId: input.deviceId ?? null,
      at: new Date(this.clock?.now() ?? Date.now()).toISOString(), ...(input.refId ? { refId: input.refId } : {}) };
    this.buffer.push(event);
    if (this.buffer.length > LIVE_BUFFER_SIZE) this.buffer.shift();
    for (const listener of this.listeners) {
      try { listener(event); } catch (error) { console.warn(`[Live] event listener failed: ${(error as Error).message}`); }
    }
    return event;
  }

  subscribe(listener: (event: LiveEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Id of the newest event (null before the first one): where a fresh client starts. */
  cursor(): string | null { return this.seq ? `${this.boot}-${this.seq}` : null; }

  /** Events after `after`, keeping only those `visible` accepts (the caller's devices). */
  since(after: string | undefined, visible: (event: LiveEvent) => boolean = () => true): LiveEventsPage {
    const cursor = this.cursor();
    const match = after === undefined ? null : /^([0-9a-z]+)-(\d+)$/.exec(after);
    if (!match || match[1] !== this.boot) return { reset: true, events: [], cursor };
    const seq = Number(match[2]);
    const oldest = this.buffer.length ? seqOf(this.buffer[0].eventId) : this.seq + 1;
    if (seq > this.seq || seq < oldest - 1) return { reset: true, events: [], cursor };
    return { reset: false, events: this.buffer.filter(e => seqOf(e.eventId) > seq && visible(e)), cursor };
  }
}
