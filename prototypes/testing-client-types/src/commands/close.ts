import { z } from 'zod';
import { defineCommand, fail, next } from '../core.js';
export const input = { id: z.string(), reason: z.enum(['done', 'dup']).optional() };
export default defineCommand({
  input, output: z.object({ id: z.string(), closed: z.boolean() }), errors: ['NOT_FOUND', 'CONFLICT'],
  async run({ input }) {
    if (input.id === 'x') return fail('NOT_FOUND', { resource: 'issue', id: input.id });
    void next('issue reopen', { id: input.id });          // mutual
    void next('issue close', { id: input.id, reason: 'dup' }); // self
    return { id: input.id, closed: true };
  },
});
