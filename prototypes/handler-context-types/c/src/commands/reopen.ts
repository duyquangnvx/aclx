import { z } from 'zod';
import { defineCommand } from '../app.js';
import { fail, next, type IsAny, type Equal } from '../core.js';
export const input = { id: z.string() };
export default defineCommand({
  input, output: z.object({ id: z.string() }), errors: ['CONFLICT'],
  execution: { effect: 'write', idempotency: 'natural' },
  async run({ input, ctx }) {
    const verboseExact: Equal<typeof ctx.config.verbose, boolean> = true;
    const notAny: IsAny<typeof ctx> = false;
    // @ts-expect-error config has no token (an unused directive if ctx were any)
    void ctx.config.token;
    void next('issue close', { id: input.id });  // mutual
    if (input.id === '') return fail('CONFLICT', { reason: 'empty' });
    void [verboseExact, notAny];
    return ctx.api.reopen(input.id);
  },
});
