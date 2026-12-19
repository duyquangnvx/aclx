import { cli } from './cli.js';
import { testCli, assertOk } from './core.js';
const t = testCli(cli);
export async function ok() {
  const r = await t.run('issue close', { id: '1' });
  assertOk(r.envelope);
  const closed: boolean = r.envelope.data.closed;
  const s = await t.run('status');
  // @ts-expect-error wrong input type (would pass if the client collapsed to any)
  await t.run('issue close', { id: 1 });
  const o = await t.run('issue reopen', { id: '1' });
  assertOk(o.envelope);
  // @ts-expect-error reopen output has no `closed`
  void o.envelope.data.closed;
  return [closed, s.exitCode];
}
