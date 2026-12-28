import { z } from "zod";

import { createHttpClient, HTTP_ERRORS, httpFail } from "../../../../../http.ts";
import { defineCommand } from "../../../../../index.ts";

export const input = {
  url: z.url(),
  hangs: z.enum(["first", "newer"]),
  untilStopped: z.boolean().default(false),
};

export default defineCommand({
  input,
  description: "Change something with a token of its own, which a vault keeps waiting for",
  output: z.null(),
  execution: { effect: "write", idempotency: "none" },
  errors: [...HTTP_ERRORS],
  cli: { positional: ["url", "hangs"] },
  run: async ({ input: { url, hangs, untilStopped }, signal }) => {
    const vault = new URL("/vault", url);
    const service = createHttpClient({
      service: "the service",
      url,
      token: async (options) => {
        if (hangs === "newer" && options === undefined) return "refused";
        const kept = await fetch(vault, untilStopped ? { signal } : {});
        return kept.text();
      },
      timeoutMs: 60_000,
      signal,
    });
    const sent = await service.write({ method: "POST", path: [], reply: () => null });
    return sent.ok ? null : httpFail(sent);
  },
});
