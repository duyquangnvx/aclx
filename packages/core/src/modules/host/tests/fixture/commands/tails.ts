import process from "node:process";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

import { defineCommand, t } from "../../../../../index.ts";

const BETWEEN_LINES_MS = 20;

export const input = {};

async function* lines(signal: AbortSignal) {
  try {
    for (;;) {
      yield "line\n";
      await sleep(BETWEEN_LINES_MS, undefined, { signal });
    }
  } finally {
    process.stderr.write("stream closed\n");
  }
}

export default defineCommand({
  input,
  description: "Return a stream that goes on until signal, and say on stderr when it is closed",
  output: t.file({ mimeType: "text/plain" }),
  execution: { effect: "write", idempotency: "natural" },
  run: ({ signal }) => Readable.from(lines(signal)),
});
