import { z } from "zod";

import { content, defineCommand, t } from "../../../../../index.ts";

export const input = { text: z.string() };

export default defineCommand({
  description: "Export text as a file",
  input,
  output: t.file(),
  execution: { effect: "read" },
  run: ({ input: { text } }) => content.bytes(new TextEncoder().encode(text)),
});
