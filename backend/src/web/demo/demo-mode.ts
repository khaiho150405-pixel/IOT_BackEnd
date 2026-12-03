import { sep } from 'node:path';

/**
 * Demo mode (`npm run demo`): AIOT_DEMO=1 *and* the database lives in a folder named `.demo`
 * (backend/.demo/data). A stray AIOT_DEMO=1 in a real backend/.env therefore never writes sample
 * data into the real database and never shows the demo banner.
 */
export function isDemoMode(dataDir: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.AIOT_DEMO !== '1' || !dataDir) return false;
  return dataDir.split(/[\/]/).includes('.demo') || dataDir.includes(`${sep}.demo${sep}`);
}
