import { z } from "zod";

import { createHttpClient, HTTP_ERRORS, httpFail } from "../../../../../http.ts";
import { defineCommand } from "../../../../../index.ts";

const TIMEOUT_MS = 10_000;

export const input = { url: z.url() };

export default defineCommand({
  input,
  description: "Read a reply through the HTTP client",
  output: z.object({ reply: z.string() }),
  execution: { effect: "read" },
  errors: [...HTTP_ERRORS],
  cli: { positional: ["url"] },
  run: async ({ input: { url }, signal }) => {
    const service = createHttpClient({
      service: "the service",
      url,
      timeoutMs: TIMEOUT_MS,
      signal,
    });
    const read = await service.read({
      path: [],
      reply: (body) => new TextDecoder().decode(body),
    });
    return read.ok ? { reply: read.value } : httpFail(read);
  },
});
