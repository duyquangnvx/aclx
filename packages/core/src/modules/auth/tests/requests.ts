import { expect } from "vitest";

import type { RunOptions, RunResult, TestOptions } from "../../../testing.ts";
import { type ClientOptions, type Handler, sending } from "../../../tests/client-cli.ts";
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

type Setup = TestOptions & {
  readonly script?: Omit<Script, "shows">;
  readonly refused?: readonly string[];
  readonly answers?: readonly (Answer | ((authorization: string | null) => Answer))[];
  readonly client?: ClientOptions;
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

export const OK: Answer = { status: 200, body: {} };
export const UNAUTHORIZED: Answer = { status: 401, body: {} };
export const BUSY: Answer = { status: 503, body: {} };

/** Runs the command `send` of a CLI whose Profile `live` a person has signed in, unless `signsIn` is false. The service answers 401 to the `refused` tokens, and gives every other one the `answers` in turn, of which the last stays; `applied` lists the bodies it did not refuse. */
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
  const { auth, ...rest } = deviceCli(undefined, methods);
  const cli = {
    ...rest,
    ...(auth === undefined ? {} : { auth }),
    ...sending(
      handler,
      ({ settings: { url }, token }) => ({
        url,
        token,
        ...client,
      }),
      command,
    ),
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
