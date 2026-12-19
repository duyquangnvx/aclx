import { z } from 'zod';
import { defineCommand, next } from '../core.js';
export default defineCommand({
  input: { id: z.string() }, output: z.object({ id: z.string() }),
  async run({ input }) { void next('issue close', { id: input.id }); return { id: input.id }; },
});
