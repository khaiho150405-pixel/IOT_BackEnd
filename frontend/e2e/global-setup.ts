import { startFakeServer } from './support/fake-server';

/**
 * Starts the e2e backend on a random port and tells the test workers where it is.
 * Today this is the fake server; after package NB merges it starts backend/scripts/e2e-server.mjs.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const server = await startFakeServer();
  process.env.E2E_BASE_URL = server.url;
  return () => server.close();
}
