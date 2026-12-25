import { Readable } from "node:stream";

import { defineCommand, t } from "../../../../../index.ts";

const KEEP_ALIVE_MS = 1000;

export const input = {};

async function* neverEnding() {
  yield "one\n";
  setInterval(() => {}, KEEP_ALIVE_MS);
  await new Promise<never>(() => {});
}

export default defineCommand({
  input,
  description: "Return a stream that never ends",
  output: t.file({ mimeType: "text/plain" }),
  execution: { effect: "read" },
  run: () => Readable.from(neverEnding()),
});
