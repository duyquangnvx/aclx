import { makeApi, makeDb } from '../../shared/api.js';
import type { Host } from './core.js';
export async function makeContext(host: Host) {
  return {
    api: makeApi(host.env.API_URL ?? 'http://localhost', host.env.TOKEN ?? ''),
    db: makeDb(host.env.DB_URL ?? ':memory:'),
    config: { verbose: host.env.VERBOSE === '1' },
  };
}
export type AppContext = Awaited<ReturnType<typeof makeContext>>;
