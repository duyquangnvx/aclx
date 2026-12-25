import { Buffer } from "node:buffer";

import { defineCommand, t } from "../../../../../index.ts";

const LENGTH = 64 * 1024 * 1024;

export const input = {};

export default defineCommand({
  input,
  description: "Return more bytes than a slow reader takes in seconds",
  output: t.file({ mimeType: "text/plain" }),
  execution: { effect: "read" },
  run: () => Buffer.alloc(LENGTH, "x"),
});
