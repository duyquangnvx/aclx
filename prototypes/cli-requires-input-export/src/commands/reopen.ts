import { z } from 'zod';
import { defineCommand, fail, next } from '../core.js';
export const input = { id: z.string() };
export default defineCommand({
  input, output: z.object({ id: z.string() }), errors: ['CONFLICT'],
  async run({ input }) {
    void next('issue close', { id: input.id });           // mutual
    if (input.id === '') return fail('CONFLICT', { reason: 'empty' });
    return { id: input.id };
  },
});
