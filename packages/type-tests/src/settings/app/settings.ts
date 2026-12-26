import { z } from "zod";

export const settings = {
  url: z.url().describe("The tracker's URL"),
  timeoutMs: z.number().int().min(1).default(25_000),
  verify: z.boolean().optional(),
};
