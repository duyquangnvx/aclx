import { z } from "zod";

import { createHttpClient, HTTP_ERRORS, httpFail } from "../../../../../http.ts";
import type { GiveToken } from "../../../../definition/auth.ts";
import type { LoadedCommand } from "../../../../definition/define.ts";

export const input = {
  url: z.url(),
  timeoutMs: z.number().int().default(10_000),
};

const depsSchema = z.object({
  token: z.custom<GiveToken>((value) => typeof value === "function").optional(),
});

const reads: LoadedCommand = {
  input,
  description:
    "Read a reply through the HTTP client, with the token of the sign-in when it has one",
  output: z.object({ reply: z.string() }),
  execution: { effect: "read" },
  errors: [...HTTP_ERRORS],
  cli: { positional: ["url"] },
  run: async ({ input: given, signal, deps }) => {
    const { url, timeoutMs } = z.object(input).parse(given);
    const { token } = depsSchema.parse(deps);
    const service = createHttpClient({
      service: "the service",
      url,
      timeoutMs,
      signal,
      ...(token === undefined ? {} : { token }),
    });
    const read = await service.read({
      path: [],
      reply: (body) => new TextDecoder().decode(body),
    });
    return read.ok ? { reply: read.value } : httpFail(read);
  },
};

export default reads;
