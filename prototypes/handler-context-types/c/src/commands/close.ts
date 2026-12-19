import { z } from 'zod';
import { defineCommand } from '../app.js';
import { fail, next, type IsAny, type Equal } from '../core.js';
import type { Api, Db } from '../../../shared/api.js';
export const input = { id: z.string(), reason: z.enum(['done', 'dup']).optional() };
export default defineCommand({
  input, output: z.object({ id: z.string(), closed: z.boolean() }), errors: ['NOT_FOUND', 'CONFLICT'],
  execution: { effect: 'write', idempotency: 'natural' },
  async run({ input, ctx }) {
    const apiNotAny: IsAny<typeof ctx.api> = false;
    const apiExact: Equal<typeof ctx.api, Api> = true;
    const dbExact: Equal<typeof ctx.db, Db> = true;
    // @ts-expect-error no such method on Api (an unused directive if ctx were any)
    void ctx.api.clse(input.id);
    if (input.id === 'x') return fail('NOT_FOUND', { resource: 'issue', id: input.id });
    void next('issue reopen', { id: input.id });              // mutual
    void next('issue close', { id: input.id, reason: 'dup' }); // self
    if (ctx.config.verbose) await ctx.db.query('select 1');
    void [apiNotAny, apiExact, dbExact];
    return ctx.api.close(input.id);
  },
});
