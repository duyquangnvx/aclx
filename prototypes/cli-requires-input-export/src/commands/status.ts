import { z } from 'zod';
import { defineCommand } from '../core.js';
export const input = { verbose: z.boolean().optional() };
export default defineCommand({ input, output: z.object({ ok: z.literal(true) }), async run() { return { ok: true as const }; } });
