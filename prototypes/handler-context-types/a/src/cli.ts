import { defineCli } from './core.js';
import { makeApi, makeDb } from '../../shared/api.js';
export const cli = defineCli({
  name: 'demo',
  context: async (host: { env: Record<string, string | undefined> }) => ({
    api: makeApi(host.env.API_URL ?? 'http://localhost', host.env.TOKEN ?? ''),
    db: makeDb(host.env.DB_URL ?? ':memory:'),
    config: { verbose: host.env.VERBOSE === '1' },
  }),
  root: { commands: {
    status: () => import('./commands/status.js'),
    issue: { commands: { close: () => import('./commands/close.js'), reopen: () => import('./commands/reopen.js') } },
  } },
});
declare module './core.js' { interface Register { cli: typeof cli } }
