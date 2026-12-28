import { z } from "zod";

import { createHttpClient, HTTP_ERRORS, httpFail } from "../../../../../http.ts";
import { defineCommand } from "../../../../../index.ts";

export const input = {
  url: z.url(),
  timeoutMs: z.number().int().default(10_000),
};

export default defineCommand({
  input,
  description: "Read a reply through the HTTP client",
  output: z.object({ reply: z.string() }),
  execution: { effect: "read" },
  errors: [...HTTP_ERRORS],
  cli: { positional: ["url"] },
  run: async ({ input: { url, timeoutMs }, signal }) => {
    const service = createHttpClient({
      service: "the service",
      url,
      timeoutMs,
      signal,
    });
    const read = await service.read({
      path: [],
      reply: (body) => new TextDecoder().decode(body),
    });
    return read.ok ? { reply: read.value } : httpFail(read);
  },
});
