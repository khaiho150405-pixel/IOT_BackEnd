import { open, rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

/** Windows refuses a rename for a moment while a scanner or reader holds the target open. */
const RENAME_RETRIES = 10;
const RETRYABLE = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Writes the bytes to a temporary file next to `file`, flushes it, then renames it over `file`. */
export async function writeFileAtomic(file: string, data: Uint8Array, temp = `${file}.saving`) {
  const handle = await open(temp, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  for (let attempt = 0; ; attempt++) {
    try { return await rename(temp, file); } catch (error) {
      if (attempt >= RENAME_RETRIES || !RETRYABLE.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await sleep(20 * (attempt + 1));
    }
  }
}

/**
 * The sql.js autoSaveCallback (TypeORM rewrites the whole database after every change). TypeORM's own
 * save truncates the file and then writes it, so a process stopped in between (Ctrl+C, a crash, a
 * restart, power loss) leaves an empty or cut-off SQLite file and every account, turn and reading is
 * gone. Here the file is only ever replaced whole: it holds either the previous or the new database.
 * Saves run one at a time; when several wait, only the newest export is written. Each returned
 * promise settles once its data (or newer data) is on disk.
 */
export function atomicSaver(file: string) {
  let latest: Uint8Array | null = null;
  let queue: Promise<void> = Promise.resolve();
  const save = (data: Uint8Array): Promise<void> => {
    latest = data;
    const run = queue.catch(() => undefined).then(async () => {
      const next = latest;
      if (!next) return;
      latest = null;
      await writeFileAtomic(file, next);
    });
    queue = run;
    return run;
  };
  /** Settles once every save asked for so far is on disk (or failed): call before closing. */
  const flush = () => queue.catch(() => undefined);
  return Object.assign(save, { flush });
}
