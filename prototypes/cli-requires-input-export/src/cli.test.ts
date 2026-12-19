import { cli } from './cli.js';
import { testCli, assertOk } from './core.js';

const t = testCli(cli);

export async function ok() {
  const r = await t.run('issue close', { id: '1' });
  assertOk(r.envelope);
  const closed: boolean = r.envelope.data.closed;
  const s = await t.run('status');               // no required input → input optional
  return [closed, s.exitCode];
}
export async function failures() {
  const r = await t.run('issue close', { id: 'x' });
  if (r.envelope && !r.envelope.ok) {
    switch (r.envelope.error.code) {
      case 'NOT_FOUND': return r.envelope.error.details.resource;
      case 'CONFLICT': return r.envelope.error.details.reason;
      case 'INVALID_INPUT': return r.envelope.error.details.issues.length;
      case 'INTERNAL': return 'internal';
      case 'OUTPUT_LIMIT_EXCEEDED': return r.envelope.error.details.envelope.path;
      default: { const never: never = r.envelope.error; return never; }
    }
  }
}
export async function argvForm() { const r = await t.run(['issue', 'close', '--id', '1']); return r.envelope; }

export async function rejected() {
  // @ts-expect-error unknown path
  await t.run('issue delete', { id: '1' });
  // @ts-expect-error missing required input
  await t.run('issue close');
  // @ts-expect-error extra field
  await t.run('issue close', { id: '1', bogus: 1 });
  // @ts-expect-error wrong type
  await t.run('issue close', { id: 1 });
  const r = await t.run('issue reopen', { id: '1' });
  if (r.envelope && !r.envelope.ok) {
    // @ts-expect-error reopen does not declare NOT_FOUND
    if (r.envelope.error.code === 'NOT_FOUND') {}
  }
  assertOk(r.envelope);
  // @ts-expect-error reopen output has no `closed`
  r.envelope.data.closed;
}
