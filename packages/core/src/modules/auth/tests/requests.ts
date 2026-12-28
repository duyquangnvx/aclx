import { expect, onTestFinished, vi } from "vitest";
import { z } from "zod";

import { createHttpClient, type HttpClient, HTTP_ERRORS, httpFail } from "../../../http.ts";
import { fail, type SignedInView } from "../../../index.ts";
import type { RunOptions, RunResult, TestOptions } from "../../../testing.ts";
import type { LoadedCommand } from "../../definition/define.ts";
import {
  type Answer,
  deviceClient,
  deviceCli,
  FINISH,
  LOGIN,
  type Provider,
  type Script,
  secretsIn,
  sentTo,
  startProvider,
} from "./provider.ts";

export type Handler = (service: HttpClient) => unknown;

type Setup = TestOptions & {
  readonly script?: Omit<Script, "shows">;
  readonly refused?: readonly string[];
  readonly answers?: readonly (Answer | ((authorization: string | null) => Answer))[];
  readonly client?: Partial<Parameters<typeof createHttpClient>[0]>;
  readonly methods?: Parameters<typeof deviceCli>[1];
  readonly command?: Partial<LoadedCommand>;
  readonly signsIn?: boolean;
};

type Requests = {
  readonly provider: Provider;
  readonly send: (options?: RunOptions) => Promise<RunResult>;
  readonly run: (argv: readonly string[], options?: RunOptions) => Promise<RunResult>;
  readonly tokens: () => readonly string[];
  readonly bodies: () => readonly string[];
  readonly applied: () => readonly string[];
};

const NOW = Date.UTC(2026, 0, 1);
const TIMEOUT_MS = 60_000;

export const OK: Answer = { status: 200, body: {} };
export const UNAUTHORIZED: Answer = { status: 401, body: {} };
export const BUSY: Answer = { status: 503, body: {} };

const depsSchema = z.object({
  service: z.custom<HttpClient>((value) => typeof value === "object" && value !== null),
});

/** Runs the command `send` of a CLI whose Profile `live` a person has signed in, unless `signsIn` is false. The command is a `write` and calls the handler with a client of the service. That one answers 401 to the `refused` tokens, and gives every other one the `answers` in turn, of which the last stays. `tokens` lists the token of each request, `bodies` its body, and `applied` the bodies of those it did not refuse. Every Run has `--debug` and must print no token. */
export async function requesting(handler: Handler, setup: Setup = {}): Promise<Requests> {
  const { script, refused = [], answers = [OK], client = {}, methods, command, signsIn } = setup;
  const bodies: string[] = [];
  const applied: string[] = [];
  const provider = await startProvider({
    ...script,
    shows: (authorization, body) => {
      bodies.push(body);
      if (refused.some((token) => authorization === `Bearer ${token}`)) return UNAUTHORIZED;
      applied.push(body);
      const answer = answers[Math.min(applied.length, answers.length) - 1];
      return typeof answer === "function" ? answer(authorization) : answer;
    },
  });
  const send: LoadedCommand = {
    description: "Send a request",
    output: z.json(),
    execution: { effect: "write", idempotency: "none" },
    errors: [...HTTP_ERRORS, "NOT_FOUND"],
    run: async ({ deps }) => handler(depsSchema.parse(deps).service),
    ...command,
  };
  const { auth, ...rest } = deviceCli(undefined, methods);
  const cli = {
    ...rest,
    ...(auth === undefined ? {} : { auth }),
    commands: { send: async () => ({ input: send.input, default: send }) },
    deps: {
      load: async () => ({
        default: ({ settings: { url }, token, signal }: SignedInView<{ url: z.ZodURL }>) => ({
          service: createHttpClient({
            service: "the Podcast service",
            url,
            token,
            timeoutMs: TIMEOUT_MS,
            signal,
            ...client,
          }),
        }),
      }),
    },
  };
  const podYard = await deviceClient(provider, cli, setup);
  if (signsIn !== false) {
    await podYard.run(LOGIN);
    provider.approve();
    await podYard.run(FINISH);
  }
  const run: Requests["run"] = async (argv, options) => {
    const result = await podYard.run([...argv, "--debug"], { now: NOW, ...options });
    expect(secretsIn(result.stdout + result.stderr)).toEqual([]);
    return result;
  };
  return {
    provider,
    run,
    send: async (options) => run(["send"], options),
    tokens: () => sentTo(provider),
    bodies: () => bodies,
    applied: () => applied,
  };
}

type Write = Parameters<HttpClient["write"]>[0];

/** Sends a POST, or what `rest` says, and reports a 404 as NOT_FOUND. */
export function writing(rest: Partial<Pick<Write, "method" | "body">> = {}): Handler {
  return async (service) => {
    const written = await service.write({
      method: "POST",
      path: ["shows"],
      body: { title: "Night Trains" },
      reply: z.json(),
      refusals: [404],
      ...rest,
    });
    if (written.ok) return written.value;
    if (written.reason === "refused") return fail("NOT_FOUND", { message: written.message });
    return httpFail(written);
  };
}

/** Stops the clock that the client waits by until the test ends or moves it. */
export function holdTheClock(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  onTestFinished(() => void vi.useRealTimers());
}

const TICK_MS = 2;
const HURRIED_TICK_MS = 50;

/** Makes that clock run 25 times as fast until the test ends. */
export function hurryTheClock(): void {
  holdTheClock();
  const ticking = setInterval(() => vi.advanceTimersByTime(HURRIED_TICK_MS), TICK_MS);
  onTestFinished(() => {
    clearInterval(ticking);
  });
}
