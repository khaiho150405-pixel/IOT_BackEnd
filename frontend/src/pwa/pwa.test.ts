import { afterEach, describe, expect, it, vi } from 'vitest';
import { showUpdateBar } from './index';
import { SKIP_WAITING, watchForUpdate } from './update';
import type { ContainerLike, RegistrationLike, WorkerLike } from './update';

function fakes(controller: unknown) {
  const listeners: Record<string, Array<() => void>> = {};
  const on = (type: string, listener: () => void) => { (listeners[type] ??= []).push(listener); };
  const worker = (state = 'installing'): WorkerLike & { sent: unknown[] } => {
    const sent: unknown[] = [];
    const self = { state, sent, postMessage: (m: unknown) => { sent.push(m); }, addEventListener: (t: 'statechange', l: () => void) => on(`w:${t}`, l) };
    return self;
  };
  const registration: RegistrationLike = { waiting: null, installing: null, addEventListener: on, update: async () => undefined };
  const container: ContainerLike = { controller, addEventListener: on };
  const emit = (type: string) => { for (const l of listeners[type] ?? []) l(); };
  return { registration, container, worker, emit };
}

describe('service worker update ("Có bản mới")', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('announces a newer build once it is installed, hands over on request and reloads once', () => {
    const f = fakes({});
    const onUpdate = vi.fn();
    const reload = vi.fn();
    watchForUpdate(f.registration, f.container, onUpdate, reload);
    const next = f.worker();
    f.registration.installing = next;
    f.emit('updatefound');
    expect(onUpdate).not.toHaveBeenCalled();
    next.state = 'installed';
    f.emit('w:statechange');
    expect(onUpdate).toHaveBeenCalledTimes(1);
    (onUpdate.mock.calls[0]![0] as () => void)();
    expect(next.sent).toEqual([SKIP_WAITING]);
    f.emit('controllerchange');
    f.emit('controllerchange');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says nothing on the first install (no old worker) and never reloads by itself', () => {
    const f = fakes(null);
    const onUpdate = vi.fn();
    const reload = vi.fn();
    watchForUpdate(f.registration, f.container, onUpdate, reload);
    const first = f.worker('installed');
    f.registration.installing = first;
    f.emit('updatefound');
    f.emit('w:statechange');
    f.emit('controllerchange'); // clients.claim() of the first worker
    expect(onUpdate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a worker already waiting at start is announced; the bar has the words and a big enough button', () => {
    const f = fakes({});
    f.registration.waiting = f.worker('installed');
    const apply = vi.fn();
    watchForUpdate(f.registration, f.container, run => showUpdateBar(() => { apply(); run(); }), () => undefined);
    const bar = document.getElementById('pwa-update')!;
    expect(bar.textContent).toContain('Có bản mới');
    const button = bar.querySelector('button')!;
    expect(button.className).toContain('btn');
    button.click();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
  });
});
