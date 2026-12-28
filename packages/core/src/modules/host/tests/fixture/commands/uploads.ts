import { openAsBlob } from "node:fs";
import process from "node:process";

import { z } from "zod";

import { createHttpClient, HTTP_ERRORS, httpFail } from "../../../../../http.ts";
import { defineCommand } from "../../../../../index.ts";

const BYTES_IN_A_KILOBYTE = 1024;

export const input = {
  url: z.url(),
  file: z.string(),
  timeoutMs: z.number().int().default(60_000),
};

export default defineCommand({
  input,
  description: "Upload a file in a form through the HTTP client",
  output: z.object({ mostMemory: z.number() }),
  execution: { effect: "write", idempotency: "none" },
  errors: [...HTTP_ERRORS],
  cli: { positional: ["url", "file"] },
  run: async ({ input: { url, file, timeoutMs }, signal }) => {
    const service = createHttpClient({ service: "the service", url, timeoutMs, signal });
    const form = new FormData();
    form.set("file", await openAsBlob(file), "recording.mp3");
    const sent = await service.write({ method: "POST", path: [], body: form, reply: () => null });
    if (!sent.ok) return httpFail(sent);
    return { mostMemory: process.resourceUsage().maxRSS * BYTES_IN_A_KILOBYTE };
  },
});
