/**
 * "Có bản mới": a new service worker (new build) finished installing while an old one still
 * controls the page. The page asks it to take over and reloads once; nothing reloads by itself.
 */
export interface WorkerLike {
  state: string;
  postMessage(message: unknown): void;
  addEventListener(type: 'statechange', listener: () => void): void;
}
export interface RegistrationLike {
  waiting: WorkerLike | null;
  installing: WorkerLike | null;
  addEventListener(type: 'updatefound', listener: () => void): void;
  update(): Promise<unknown>;
}
export interface ContainerLike {
  controller: unknown;
  addEventListener(type: 'controllerchange', listener: () => void): void;
}

export const SKIP_WAITING = 'skip-waiting';

/**
 * Calls `onUpdate(apply)` once a newer worker is waiting and an older one controls the page
 * (on the very first install there is nothing to update). `apply` hands over and reloads.
 */
export function watchForUpdate(registration: RegistrationLike, container: ContainerLike, onUpdate: (apply: () => void) => void, reload: () => void) {
  let announced = false;
  let reloading = false;
  const announce = (worker: WorkerLike) => {
    if (announced || !container.controller) return;
    announced = true;
    onUpdate(() => { worker.postMessage(SKIP_WAITING); });
  };
  if (registration.waiting) announce(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    if (!worker) return;
    worker.addEventListener('statechange', () => { if (worker.state === 'installed') announce(worker); });
  });
  container.addEventListener('controllerchange', () => {
    // Only a hand-over the user asked for reloads the page; the first install's claim does not.
    if (!announced || reloading) return;
    reloading = true;
    reload();
  });
}
