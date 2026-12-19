import { z } from "zod";

import { content, defineCommand, t } from "../../../../../index.ts";

export const input = { title: z.string().optional(), logo: t.file().optional().describe("A logo") };

export default defineCommand({
  description: "Write a report",
  input,
  output: z.object({
    report: t.file({ mimeType: "application/pdf" }).describe("The report"),
    preview: t.image().optional(),
  }),
  execution: { effect: "read" },
  run: () => ({ report: content.bytes(new Uint8Array()) }),
});
