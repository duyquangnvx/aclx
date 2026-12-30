import { join } from "node:path";
import { Readable } from "node:stream";
import { setImmediate } from "node:timers/promises";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { type Cli, collection, defineCli, fail, page, t } from "../../index.ts";
import { testCli } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { authWith } from "./tests/service.ts";

type Factory = NonNullable<NonNullable<Parameters<typeof testCli>[1]>["deps"]>;

const TOKEN = "eyJhbGciOi.pod-yard_7";
const SIGNED_IN = { env: { POD_YARD_TOKEN: TOKEN } };

const NO_SIGN_IN =
  "A sign-in is needed, and there is none. Ask the user to put an access token in a file and give its path to 'pod-yard self auth login --token-file <path>'. The user can also set POD_YARD_TOKEN for one call";

const LOGIN = {
  command: "pod-yard self auth login",
  argv: ["pod-yard", "self", "auth", "login"],
};

const NOT_A_TOKEN =
  "A sign-in is needed, and POD_YARD_TOKEN holds a character that no access token has, such as a line break. The token came from POD_YARD_TOKEN, so ask the user to set that variable to another one";

const RUN_META = {
  runId: "019b76da-a800-7000-8000-000000000000",
  durationMs: 0,
  warnings: [],
  profile: null,
};

const viewSchema = z.object({
  token: z.custom<() => Promise<string>>((value) => typeof value === "function"),
});

function tokenIn(view: unknown): () => Promise<string> {
  return viewSchema.parse(view).token;
}

const passView: Factory = (view) => view;

const startsEarly: Factory = (view) => {
  const bearer = tokenIn(view)();
  return { token: async () => bearer };
};

const WRITE = { effect: "write", idempotency: "none" } as const;

function commandOf(run: LoadedCommand["run"], rest: Partial<LoadedCommand> = {}): LoadedCommand {
  return {
    description: "Work",
    output: z.object({ done: z.boolean() }),
    execution: { effect: "read" },
    errors: [],
    run,
    ...rest,
  };
}

const callsToken = async ({ deps }: { readonly deps?: unknown }): Promise<object> => ({
  done: (await tokenIn(deps)()) !== "",
});

const inError = async (token: Promise<string>): Promise<never> => {
  try {
    await token;
  } catch (cause) {
    throw new Error("GET /shows failed", { cause });
  }
  throw new Error("expected no sign-in");
};

function cliOf(command: LoadedCommand, rest: Partial<Cli> = {}): Cli {
  return {
    name: "pod-yard",
    settings: { url: z.url().default("https://pods.example") },
    auth: authWith({}),
    commands: { cmd: async () => ({ input: command.input, default: command }) },
    deps: { load: async () => ({ default: passView }) },
    ...rest,
  };
}

const dryRunnable = {
  execution: WRITE,
  planOutput: z.null(),
  plan: () => null,
};

describe("a Run without a sign-in", () => {
  test.each([
    { state: "is not set", env: {}, message: NO_SIGN_IN, command: LOGIN },
    {
      state: "is empty",
      env: { POD_YARD_TOKEN: "" },
      message: NO_SIGN_IN,
      command: LOGIN,
    },
    {
      state: "holds what no token can",
      env: { POD_YARD_TOKEN: "ana\nben" },
      message: NOT_A_TOKEN,
      command: {},
    },
  ])("fails before the factory when the variable $state", async ({ env, message, command }) => {
    let built = false;
    const deps = (): object => {
      built = true;
      return {};
    };

    const result = await testCli(cliOf(commandOf(() => ({ done: true }))), { env, deps }).run([
      "cmd",
    ]);

    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "AUTH_REQUIRED",
        message,
        outcome: "not_started",
        recovery: { strategy: "manual", ...command },
      },
      meta: RUN_META,
    });
    expect(result.exitCode).toBe(3);
    expect(built).toBe(false);
    expect(result).not.toHaveProperty("thrown");
  });

  test("fails a dry run in the same way, and a CLI without Dependencies", async () => {
    const { deps: _deps, ...bare } = cliOf(commandOf(() => ({ done: true }), dryRunnable));

    const result = await testCli(bare).run(["cmd", "--dry-run"]);

    expect(result.envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", outcome: "not_started" },
    });
  });
});

describe("a Run with a token in the environment", () => {
  test("gives it to the factory as token()", async () => {
    const command = commandOf(({ deps }) => deps, { output: z.object({ bearer: z.string() }) });
    const cli = cliOf(command, {
      deps: {
        load: async () => ({
          default: async (view: object) => ({ bearer: await tokenIn(view)() }),
        }),
      },
    });

    const result = await testCli(cli, SIGNED_IN).run(["cmd"]);

    expect(result.envelope).toMatchObject({ ok: true, data: { bearer: TOKEN } });
  });
});

describe("the check of the sign-in", () => {
  test("comes after the input, the Confirmation and the Settings", async () => {
    const command = commandOf(() => ({ done: true }), {
      input: { id: z.string() },
      execution: { effect: "destructive", idempotency: "natural" },
    });
    const client = testCli(cliOf(command, { settings: { url: z.url() } }));
    const env = { POD_YARD_URL: "https://pods.example" };

    const invalid = await client.run(["cmd"]);
    const unconfirmed = await client.run(["cmd", "--id", "1"]);
    const unset = await client.run(["cmd", "--id", "1", "--yes"]);
    const signedOut = await client.run(["cmd", "--id", "1", "--yes"], { env });

    expect(invalid.envelope).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(unconfirmed.envelope).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
    expect(unset.envelope).toMatchObject({ error: { code: "USER_ACTION_REQUIRED" } });
    expect(signedOut.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
  });

  test("comes after the choice of the Profile", async () => {
    const command = commandOf(() => ({ done: true }));
    const client = testCli(cliOf(command, { settings: { url: z.url() } }));
    for (const name of ["live", "staging"]) {
      await client.run(["self", "profile", "set", name, "--url", "https://pods.example"]);
    }

    const undecided = await client.run(["cmd"]);
    const signedOut = await client.run(["cmd", "--profile", "live"]);

    expect(undecided.envelope).toMatchObject({ error: { code: "AMBIGUOUS" } });
    expect(signedOut.envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED" },
      meta: { profile: "live" },
    });
  });

  test.each([
    [["--help"]],
    [["cmd", "--help"]],
    [["cmd", "--schema"]],
    [["--context"]],
    [["--version"]],
    [["self", "skills", "status"]],
  ])("does not come before %j", async (argv) => {
    const packageRoot = join(import.meta.dirname, "..", "discovery", "tests", "packages", "full");
    const cli = cliOf(commandOf(() => ({ done: true })));

    const result = await testCli(cli, { packageRoot }).run(argv);

    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
  });
});

describe("a command with auth: false", () => {
  test("runs without a sign-in, and also when the variable holds no token", async () => {
    const client = testCli(cliOf(commandOf(() => ({ done: true }), { auth: false })));

    const unset = await client.run(["cmd"]);
    const wrong = await client.run(["cmd"], { env: { POD_YARD_TOKEN: "ana\nben" } });

    expect(unset.envelope).toMatchObject({ ok: true, data: { done: true } });
    expect(wrong.envelope).toMatchObject({ ok: true, data: { done: true } });
  });

  test("gets the token when there is one", async () => {
    const command = commandOf(async ({ deps }) => ({ bearer: await tokenIn(deps)() }), {
      auth: false,
      output: z.object({ bearer: z.string() }),
    });

    const result = await testCli(cliOf(command), SIGNED_IN).run(["cmd"]);

    expect(result.envelope).toMatchObject({ ok: true, data: { bearer: TOKEN } });
  });

  const planCallsToken = {
    ...dryRunnable,
    plan: async (args: { readonly deps?: unknown }) => {
      await callsToken(args);
      return null;
    },
  };
  const asksInFactory = {
    deps: {
      load: async () => ({ default: async (view: object) => ({ bearer: await tokenIn(view)() }) }),
    },
  };

  test.each([
    { stage: "the factory", rest: {}, cli: asksInFactory, outcome: "not_started" },
    { stage: "a plan", rest: planCallsToken, cli: {}, outcome: "not_applied" },
    { stage: "a read", rest: {}, cli: {}, outcome: "not_applied" },
    {
      stage: "a natural write",
      rest: { execution: { effect: "write", idempotency: "natural" } as const },
      cli: {},
      outcome: "unknown",
    },
    {
      stage: "a write",
      rest: { execution: WRITE },
      cli: {},
      outcome: "unknown",
      recovery: { strategy: "reconcile" },
    },
  ])(
    "ends in AUTH_REQUIRED when $stage calls token() without a sign-in",
    async ({ rest, cli, outcome, recovery = { strategy: "manual", ...LOGIN } }) => {
      const result = await testCli(cliOf(commandOf(callsToken, { auth: false, ...rest }), cli)).run(
        ["cmd"],
      );

      expect(result.envelope).toEqual({
        ok: false,
        error: { code: "AUTH_REQUIRED", message: NO_SIGN_IN, outcome, recovery },
        meta: RUN_META,
      });
      expect(result.exitCode).toBe(3);
    },
  );

  test("ends in AUTH_REQUIRED when a page or a returned stream calls token()", async () => {
    const paged = commandOf(
      async ({ deps }) => {
        await tokenIn(deps)();
        return page([], { nextCursor: null });
      },
      {
        auth: false,
        output: collection(z.object({ id: z.string() }), {
          pagination: { defaultLimit: 1, maxLimit: 1 },
        }),
      },
    );
    const streamed = commandOf(
      ({ deps }) =>
        Readable.from(
          (async function* download() {
            yield new TextEncoder().encode(await tokenIn(deps)());
          })(),
        ),
      { auth: false, output: t.file() },
    );

    const page1 = await testCli(cliOf(paged)).run(["cmd", "--all"]);
    await using client = testCli(cliOf(streamed));
    const kept = await client.run(["cmd"]);
    const printed = await client.run(["cmd", "--output", "-"]);

    for (const { envelope } of [page1, kept, printed]) {
      expect(envelope).toMatchObject({
        error: { code: "AUTH_REQUIRED", outcome: "not_applied", message: NO_SIGN_IN },
      });
    }
  });

  test.each([
    { wrapping: "in another", wrap: inError },
    {
      wrapping: "in another that is wrapped too",
      wrap: async (token: Promise<string>) =>
        inError(token).catch((cause: unknown) => {
          throw new TypeError("the client gave up", { cause });
        }),
    },
    {
      wrapping: "with others in an AggregateError",
      wrap: async (token: Promise<string>) =>
        Promise.any([Promise.reject(new Error("no reply")), inError(token)]),
    },
  ])("ends in AUTH_REQUIRED when the app wraps the error $wrapping", async ({ wrap }) => {
    const command = commandOf(async ({ deps }) => wrap(tokenIn(deps)()), { auth: false });

    const result = await testCli(cliOf(command)).run(["cmd"]);

    expect(result.envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", outcome: "not_applied", message: NO_SIGN_IN },
    });
    expect(result.thrown).toBeInstanceOf(Error);
  });

  test("ends in what the app makes of the failure when it catches it", async () => {
    const reported = commandOf(
      async ({ deps }) => {
        try {
          return await callsToken({ deps });
        } catch {
          return fail("USER_ACTION_REQUIRED", { message: "Ask Ana to sign in" });
        }
      },
      { auth: false, errors: ["USER_ACTION_REQUIRED"] },
    );
    const recovered = commandOf(
      async ({ deps }) => callsToken({ deps }).catch(() => ({ done: false })),
      { auth: false },
    );
    const looping = new Error("a loop of its own");
    looping.cause = looping;
    const broken = commandOf(
      async ({ deps }) =>
        callsToken({ deps }).catch(() => {
          throw looping;
        }),
      { auth: false },
    );

    const failed = await testCli(cliOf(reported)).run(["cmd"]);
    const succeeded = await testCli(cliOf(recovered)).run(["cmd"]);
    const thrown = await testCli(cliOf(broken)).run(["cmd"]);

    expect(failed.envelope).toMatchObject({
      error: { code: "USER_ACTION_REQUIRED", message: "Ask Ana to sign in" },
    });
    expect(succeeded.envelope).toMatchObject({ ok: true, data: { done: false } });
    expect(thrown.envelope).toMatchObject({ error: { code: "INTERNAL" } });
  });

  test("may ask for the token before it needs it", async () => {
    const later = commandOf(
      async ({ deps }) => {
        await setImmediate();
        return callsToken({ deps });
      },
      { auth: false },
    );
    const never = commandOf(() => ({ done: true }), { auth: false });

    const needed = await testCli(cliOf(later), { deps: startsEarly }).run(["cmd"]);
    const unneeded = await testCli(cliOf(never), { deps: startsEarly }).run(["cmd"]);

    expect(needed.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(unneeded.envelope).toMatchObject({ ok: true });
  });
});

describe("the token", () => {
  test("is not in what --debug prints of an error that holds it", async () => {
    const command = commandOf(async ({ deps }) => {
      const headers = { authorization: `Bearer ${await tokenIn(deps)()}` };
      throw Object.assign(new Error("401 from the service"), { request: { headers } });
    });

    const result = await testCli(cliOf(command), SIGNED_IN).run(["cmd", "--debug"]);

    expect(result.stderr).toContain("401 from the service");
    expect(result.stderr).toContain("Bearer ***");
    expect(result.stderr).not.toContain(TOKEN);
  });
});

test("defineCli refuses auth without settings", () => {
  const forgotten: Pick<Cli, "settings"> = {};
  const declared = { name: "x", commands: {}, auth: authWith({}) } as const;

  expect(() => defineCli({ ...declared, ...forgotten })).toThrow(
    new TypeError(
      "defineCli() expected settings beside auth: a sign-in is for the service that the Settings name",
    ),
  );
  expect(() => defineCli({ ...declared, settings: { url: z.url() } })).not.toThrow();
});

test.each([
  {
    wrong: { server: "team" },
    message: "defineCli() auth.server 'team' is not a Setting of this CLI",
  },
  {
    wrong: { methods: [] },
    message:
      "defineCli() expected auth.methods to list at least one of browser, device, token, got []",
  },
  {
    wrong: { methods: ["token", "sms"] },
    message:
      "defineCli() expected auth.methods to list at least one of browser, device, token, got [token, sms]",
  },
])("defineCli refuses the auth of a caller without types: $message", ({ wrong, message }) => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- What only a caller without the types can declare.
  const auth = { ...authWith({}), ...wrong } as ReturnType<typeof authWith>;

  expect(() => defineCli({ name: "x", commands: {}, settings: { url: z.url() }, auth })).toThrow(
    new TypeError(message),
  );
});
