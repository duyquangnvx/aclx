import { z } from "zod";

import { createHttpClient, type HttpClient, HTTP_ERRORS, httpFail } from "../http.ts";
import { type Cli, fail, type SignedInView } from "../index.ts";
import type { LoadedCommand } from "../modules/definition/define.ts";

const TIMEOUT_MS = 60_000;

type Options = Parameters<typeof createHttpClient>[0];

export type ClientOptions = Partial<Options>;

export type Handler = (service: HttpClient) => unknown;

type View = SignedInView<{ url: z.ZodURL }>;

const depsSchema = z.object({
  service: z.custom<HttpClient>((value) => typeof value === "object" && value !== null),
});

/** The part of a CLI whose command `send` calls `handler` with a client of the service, which `clientFor` completes from what the Dependencies factory receives. The command is a `write` that is not idempotent, unless `command` says otherwise. */
export function sending(
  handler: Handler,
  clientFor: (view: View) => ClientOptions & Pick<Options, "url">,
  command: Partial<LoadedCommand> = {},
): Pick<Cli, "commands"> & Required<Pick<Cli, "deps">> {
  const send: LoadedCommand = {
    description: "Send a request",
    output: z.json(),
    execution: { effect: "write", idempotency: "none" },
    errors: [...HTTP_ERRORS, "NOT_FOUND", "CONFLICT"],
    run: async ({ deps }) => handler(depsSchema.parse(deps).service),
    ...command,
  };
  return {
    commands: { send: async () => ({ input: send.input, default: send }) },
    deps: {
      load: async () => ({
        default: (view: View) => ({
          service: createHttpClient({
            service: "the Podcast service",
            timeoutMs: TIMEOUT_MS,
            signal: view.signal,
            ...clientFor(view),
          }),
        }),
      }),
    },
  };
}

type Write = Parameters<HttpClient["write"]>[0];

export const NEW_SHOW = {
  method: "POST",
  path: ["shows"],
  body: { title: "Night Trains" },
} as const;

/** Sends a write, and reports a 404 as NOT_FOUND. */
export function writing(request: Omit<Write, "reply" | "refusals">): Handler {
  return async (service) => {
    const written = await service.write({ ...request, reply: z.json(), refusals: [404] });
    if (written.ok) return written.value;
    if (written.reason === "refused") return fail("NOT_FOUND", { message: written.message });
    return httpFail(written);
  };
}
