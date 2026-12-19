import { z } from 'zod';
import { defineCommand } from '../app.js';
import { fail, next, type IsAny, type Equal } from '../core.js';
export const input = { verbose: z.boolean().optional() };
export default defineCommand({
  input, output: z.object({ ok: z.literal(true), verbose: z.boolean() }),
  execution: { effect: 'read' },
  async run({ input, ctx }) { return { ok: true as const, verbose: input.verbose ?? ctx.config.verbose }; },
});
