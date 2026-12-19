import { z } from 'zod';
import { defineCommand } from '../core.js';
export const input = { id: z.string() };
export default defineCommand({ input: { id: z.number() }, output: z.object({ id: z.number() }), async run({ input }) { return { id: input.id }; } });
