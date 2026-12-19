import { defineCli } from './core.js';
import { makeContext, type AppContext } from './context.js';
export const cli = defineCli({
  name: 'demo',
  context: makeContext,
  root: { commands: {
    status: () => import('./commands/status.js'),
    issue: { commands: { close: () => import('./commands/close.js'), reopen: () => import('./commands/reopen.js') } },
  } },
});
declare module './core.js' { interface Register { cli: typeof cli; context: AppContext } }
