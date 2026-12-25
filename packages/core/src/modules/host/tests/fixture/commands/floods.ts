import { Readable } from "node:stream";

import { defineCommand, t } from "../../../../../index.ts";

const CHUNK_LENGTH = 64 * 1024;

export const input = {};

function* neverEnding() {
  for (;;) yield "x".repeat(CHUNK_LENGTH);
}

export default defineCommand({
  input,
  description: "Return a stream that yields for ever without waiting",
  output: t.file({ mimeType: "text/plain" }),
  execution: { effect: "read" },
  run: () => Readable.from(neverEnding()),
});
