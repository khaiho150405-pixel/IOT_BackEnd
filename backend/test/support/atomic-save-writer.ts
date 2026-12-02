// Child process for test/web/atomic-save.test.ts: saves 2 MB "databases" in a loop until killed.
// Database n is n % 256 repeated, so a cut-off or mixed file is easy to spot.
import { atomicSaver } from '../../src/web/db/atomic-save';

const SIZE = 2 * 1024 * 1024;
const save = atomicSaver(process.argv[2]!);
void (async () => {
  await save(new Uint8Array(SIZE).fill(0));
  process.stdout.write('READY\n');
  for (let n = 1; ; n++) await save(new Uint8Array(SIZE).fill(n % 256));
})();
