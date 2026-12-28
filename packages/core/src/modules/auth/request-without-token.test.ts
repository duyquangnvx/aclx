import { chmod } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { httpFail } from "../../http.ts";
import type { Interrupt } from "../host/host.ts";
import { tempDir } from "./tests/files.ts";
import { ACCESS_TOKEN, granted, oauthError, type Script } from "./tests/provider.ts";
import { requesting, writing } from "./tests/requests.ts";

const VARIABLE = "POD_YARD_TOKEN";
const REPLACE = `The token came from ${VARIABLE}, so ask the user to set that variable to another one`;
const LOGIN = {
  strategy: "manual",
  command: "pod-yard self auth login --profile live",
  argv: ["pod-yard", "self", "auth", "login", "--profile", "live"],
};
const NO_COMMAND = { strategy: "manual" };
const RUN_LOGIN = `Run '${LOGIN.command}' and show the user the link that it returns`;
const TOKEN_FILE = `Ask the user to put an access token in a file and give its path to '${LOGIN.command} --token-file <path>'`;
const LONG_EXPIRED = Date.UTC(2100, 0, 1);
const READ_ONLY_FILE = 0o400;
const WRITABLE_FILE = 0o600;

const createShow = writing();

describe("a refused token without a newer one", () => {
  test.each<{
    readonly why: string;
    readonly script: Script;
    readonly problem: string;
    readonly renewals: number;
  }>([
    {
      why: "the server gave nothing to renew it with",
      script: { token: () => granted({ refresh_token: undefined }) },
      problem:
        "The service has refused the token of the Profile 'live', and the server gave nothing to renew it with",
      renewals: 0,
    },
    {
      why: "the server has ended the sign-in",
      script: { renewal: () => oauthError("invalid_grant") },
      problem: "The server has ended the sign-in of the Profile 'live'",
      renewals: 1,
    },
    {
      why: "the server gives the same one again",
      script: { renewal: () => granted() },
      problem: "The service has refused the token of the Profile 'live', also after a renewal",
      renewals: 1,
    },
  ])("is AUTH_REQUIRED with the login at once when $why", async (row) => {
    const { script, problem, renewals } = row;
    const { send, provider, tokens } = await requesting(createShow, {
      refused: [ACCESS_TOKEN],
      script,
    });

    const { envelope } = await send();

    expect(envelope).toHaveProperty("error", {
      code: "AUTH_REQUIRED",
      message: problem,
      outcome: "not_applied",
      recovery: LOGIN,
    });
    expect(tokens()).toEqual([ACCESS_TOKEN]);
    expect(provider.renewals()).toBe(renewals);
  });

  test("is AUTH_REQUIRED at once when a person gave it, and says once how to give another", async () => {
    const { run, send, tokens } = await requesting(createShow, {
      refused: [ACCESS_TOKEN],
      methods: ["token"],
      signsIn: false,
    });
    await run(["self", "auth", "login", "--token-file", "-"], { stdin: ACCESS_TOKEN });

    const { envelope } = await send();

    expect(envelope).toHaveProperty("error", {
      code: "AUTH_REQUIRED",
      message: `The service has refused the token of the Profile 'live', and one that a person gave cannot be renewed. ${TOKEN_FILE}`,
      outcome: "not_applied",
      recovery: LOGIN,
    });
    expect(tokens()).toEqual([ACCESS_TOKEN]);
  });

  test("is AUTH_REQUIRED at once when it came from the variable, which is named once", async () => {
    const { send, provider, tokens } = await requesting(createShow, {
      refused: [ACCESS_TOKEN],
    });
    const env = { [VARIABLE]: ACCESS_TOKEN, POD_YARD_URL: provider.url };

    const { envelope } = await send({ env });

    expect(envelope).toHaveProperty("error", {
      code: "AUTH_REQUIRED",
      message: `The service has refused the token. ${REPLACE}`,
      outcome: "not_applied",
      recovery: NO_COMMAND,
    });
    expect(tokens()).toEqual([ACCESS_TOKEN]);
    expect(provider.renewals()).toBe(0);
  });

  test("says once how to sign in when an earlier change leaves no room for the command", async () => {
    const { send } = await requesting(
      async (service) => {
        const failed = await service.read({ path: ["shows"], reply: () => null });
        return failed.ok ? null : httpFail(failed, { partial: "Created the Show." });
      },
      { refused: [ACCESS_TOKEN], script: { renewal: () => oauthError("invalid_grant") } },
    );

    const { envelope } = await send();

    expect(envelope).toHaveProperty("error", {
      code: "AUTH_REQUIRED",
      message: `Created the Show. The server has ended the sign-in of the Profile 'live'. ${RUN_LOGIN}`,
      outcome: "partial",
      recovery: { strategy: "reconcile" },
    });
  });

  test.each([
    { how: "closes the connection", answer: "drop", cause: "network" },
    { how: "is overloaded", answer: { status: 503, body: {} }, cause: "upstream" },
  ] as const)(
    "is UNAVAILABLE when the server that renews it $how, and is asked for once in the Run",
    async ({ answer, cause }) => {
      const { send, provider, tokens } = await requesting(
        async (service) => {
          await createShow(service);
          return createShow(service);
        },
        { refused: [ACCESS_TOKEN], script: { renewal: () => answer } },
      );

      const { envelope } = await send();

      expect(envelope).toMatchObject({
        error: {
          code: "UNAVAILABLE",
          message: expect.stringContaining(
            `The sign-in server at ${provider.url} could not`,
          ) as unknown,
          outcome: "not_applied",
          recovery: { strategy: "retry" },
          details: { cause },
        },
      });
      expect(provider.renewals()).toBe(1);
      expect(tokens()).toEqual([ACCESS_TOKEN]);
    },
  );

  test("needs a person when nothing can be stored, and no renewal is sent", async () => {
    const config = await tempDir();
    const { send, provider } = await requesting(createShow, {
      refused: [ACCESS_TOKEN],
      env: { POD_YARD_CONFIG_DIR: config },
    });
    const lock = join(config, "sign-in-turns", "live.lock");
    await chmod(lock, READ_ONLY_FILE);

    const { envelope } = await send();
    await chmod(lock, WRITABLE_FILE);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining(`Could not write ${lock}`) as unknown,
        outcome: "unknown",
      },
    });
    expect(provider.renewals()).toBe(0);
  });
});

describe("a request that gets no token", () => {
  const command = { auth: false } as const;

  test("is AUTH_REQUIRED and not sent without a sign-in", async () => {
    const { send, tokens } = await requesting(createShow, { command, signsIn: false });

    const { envelope } = await send();

    expect(envelope).toHaveProperty("error", {
      code: "AUTH_REQUIRED",
      message: "A sign-in is needed, and the Profile 'live' has none",
      outcome: "not_applied",
      recovery: LOGIN,
    });
    expect(tokens()).toEqual([]);
  });

  test("says once what is wrong with the variable", async () => {
    const { send, provider } = await requesting(createShow, { command, signsIn: false });
    const env = { [VARIABLE]: "two\nlines", POD_YARD_URL: provider.url };

    const { envelope } = await send({ env });

    expect(envelope).toHaveProperty("error", {
      code: "AUTH_REQUIRED",
      message: `A sign-in is needed, and ${VARIABLE} holds a character that no access token has, such as a line break. ${REPLACE}`,
      outcome: "not_applied",
      recovery: NO_COMMAND,
    });
  });

  test("is UNAVAILABLE and not sent when an expired one gets no renewal", async () => {
    const { send, provider, tokens } = await requesting(createShow, {
      command,
      script: { renewal: () => "drop" },
    });

    const { envelope } = await send({ now: LONG_EXPIRED });

    expect(envelope).toMatchObject({
      error: { code: "UNAVAILABLE", outcome: "not_applied", details: { cause: "network" } },
    });
    expect(provider.renewals()).toBe(1);
    expect(tokens()).toEqual([]);
  });
});

describe("a token of the app's own", () => {
  test("that stays the same fails at once", async () => {
    const { send, tokens } = await requesting(createShow, {
      refused: ["fixed"],
      client: { token: async () => "fixed" },
    });

    const { envelope } = await send();

    expect(envelope).toHaveProperty("error", {
      code: "AUTH_REQUIRED",
      message: "The Podcast service does not accept the credentials of this request (status 401)",
      outcome: "not_applied",
      recovery: LOGIN,
    });
    expect(tokens()).toEqual(["fixed"]);
  });

  test("lets an error of its own through", async () => {
    const { send, tokens } = await requesting(createShow, {
      refused: ["fixed"],
      client: {
        token: async (options) => {
          if (options === undefined) return "fixed";
          throw new Error("The vault is closed");
        },
      },
    });

    const { envelope, stderr } = await send();

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "unknown" } });
    expect(stderr).toContain("The vault is closed");
    expect(tokens()).toEqual(["fixed"]);
  });

  test.each([
    { which: "the first one", hangs: () => true, sent: [], said: "was stopped before it was sent" },
    {
      which: "a newer one",
      hangs: (refused: string | undefined) => refused !== undefined,
      sent: ["fixed"],
      said: "The Run was stopped before the request was sent again",
    },
  ])("does not hold up a stopped Run while it waits for $which", async (row) => {
    const { hangs, sent, said } = row;
    const interrupts = Promise.withResolvers<(signal: Interrupt) => void>();
    const { send, tokens } = await requesting(createShow, {
      refused: ["fixed"],
      client: {
        token: async (options) => {
          if (!hangs(options?.refused)) return "fixed";
          (await interrupts.promise)("SIGINT");
          return new Promise(() => undefined);
        },
      },
    });

    const { envelope } = await send({ interrupts: interrupts.resolve });

    expect(envelope).toMatchObject({
      error: {
        code: "CANCELLED",
        message: expect.stringContaining(said) as unknown,
        outcome: "not_applied",
      },
    });
    expect(tokens()).toEqual(sent);
  });
});
