import { chmod } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import type { Cli } from "../../index.ts";
import type { GiveToken } from "../definition/auth.ts";
import type { LoadedCommand } from "../definition/define.ts";
import type { Interrupt } from "../host/host.ts";
import { tempDir } from "./tests/files.ts";
import {
  ACCESS_TOKEN,
  type Answer,
  deviceCli,
  granted,
  LOGOUT,
  oauthError,
  type Provider,
  signedInClient,
  startProvider,
  until,
} from "./tests/provider.ts";
import { clientOf, login, setProfile } from "./tests/service.ts";

const NOW = Date.UTC(2026, 0, 1);
const LIFETIME_MS = 3_600_000;
const LIVE = { now: NOW };
const ABOUT_TO_EXPIRE = { now: NOW + LIFETIME_MS - 10_000 };

const SECOND_TOKEN = `${ACCESS_TOKEN}-1`;
const THIRD_TOKEN = `${ACCESS_TOKEN}-2`;
const FOREIGN_TOKEN = "access-F0reign";

const LONG_ENOUGH_TO_MEET_MS = 200;
const READ_ONLY_FILE = 0o400;
const WRITABLE_FILE = 0o600;

const SIGN_IN_AGAIN = {
  strategy: "manual",
  command: "pod-yard self auth login --profile live",
};

const HOW_TO_SIGN_IN =
  "Run 'pod-yard self auth login --profile live' and show the user the link that it returns";

const viewSchema = z.object({
  token: z.custom<GiveToken>((value) => typeof value === "function"),
});

function cliThat(
  run: (token: GiveToken) => Promise<unknown>,
  rest: Partial<LoadedCommand> = {},
): Cli {
  const command: LoadedCommand = {
    description: "Work",
    output: z.unknown(),
    execution: { effect: "read" },
    errors: [],
    run: async ({ deps }) => run(viewSchema.parse(deps).token),
    ...rest,
  };
  return {
    ...deviceCli(),
    commands: { cmd: async () => ({ input: command.input, default: command }) },
    deps: { load: async () => ({ default: (view: object) => view }) },
  };
}

const refusedOnce = cliThat(async (token) => token({ refused: await token() }));

async function given(asked: Promise<string>): Promise<string> {
  try {
    return await asked;
  } catch (thrown) {
    return thrown instanceof Error ? thrown.message : "no error";
  }
}

function refreshTokensSentTo({ received }: Provider): readonly string[] {
  return received.flatMap(({ form }) =>
    form["grant_type"] === "refresh_token" ? [form["refresh_token"] ?? ""] : [],
  );
}

describe("a token that the service refused", () => {
  test("is renewed although it looks live, and later calls and Runs get the new one", async () => {
    const provider = await startProvider();
    const cli = cliThat(async (token) => {
      const first = await token();
      return [first, await token({ refused: first }), await token()];
    });
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], LIVE);
    const next = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({ data: [ACCESS_TOKEN, SECOND_TOKEN, SECOND_TOKEN] });
    expect(next.envelope).toMatchObject({ data: [SECOND_TOKEN, THIRD_TOKEN, THIRD_TOKEN] });
    expect(provider.renewals()).toBe(2);
  });

  test("is renewed once for calls at the same time and for one that comes late", async () => {
    const provider = await startProvider();
    const cli = cliThat(async (token) => {
      const refused = await token();
      const together = await Promise.all([token({ refused }), token({ refused }), token()]);
      return [...together, await token({ refused })];
    });
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({
      data: [SECOND_TOKEN, SECOND_TOKEN, SECOND_TOKEN, SECOND_TOKEN],
    });
    expect(provider.renewals()).toBe(1);
  });

  test("is renewed when the server named no lifetime for it", async () => {
    const provider = await startProvider({ token: () => granted({ expires_in: undefined }) });
    const client = await signedInClient(provider, refusedOnce);

    const { envelope } = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({ data: SECOND_TOKEN });
  });

  test("is no reason to renew when the Run holds another one", async () => {
    const provider = await startProvider();
    const cli = cliThat(async (token) => token({ refused: FOREIGN_TOKEN }));
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({ data: ACCESS_TOKEN });
    expect(provider.renewals()).toBe(0);
  });

  test("shares a renewal that is under way", async () => {
    const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
    const provider = await startProvider({ renewal: async () => released });
    const cli = cliThat(
      async (token) => {
        const renewing = token();
        await until(() => provider.renewals() === 1);
        const instead = token({ refused: ACCESS_TOKEN });
        release(undefined);
        return Promise.all([renewing, instead]);
      },
      { auth: false },
    );
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], ABOUT_TO_EXPIRE);

    expect(envelope).toMatchObject({ data: [SECOND_TOKEN, SECOND_TOKEN] });
    expect(provider.renewals()).toBe(1);
  });
});

describe("a refused token that another process has replaced", () => {
  test("gives way to the renewed one, and no renewal is sent", async () => {
    const provider = await startProvider();
    let isInner = false;
    const cli = cliThat(async (token) => {
      const refused = await token();
      if (!isInner) {
        isInner = true;
        await client.run(["cmd"], LIVE);
      }
      return token({ refused });
    });
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({ data: SECOND_TOKEN });
    expect(provider.renewals()).toBe(1);
  });

  test("is renewed once for two Runs at the same time", async () => {
    const provider = await startProvider({
      renewal: (renewal) =>
        renewal === 1 ? granted({ access_token: SECOND_TOKEN }, LONG_ENOUGH_TO_MEET_MS) : undefined,
    });
    let started = 0;
    const cli = cliThat(async (token) => {
      const refused = await token();
      started += 1;
      await until(() => started === 2);
      return token({ refused });
    });
    const client = await signedInClient(provider, cli);

    const both = await Promise.all([client.run(["cmd"], LIVE), client.run(["cmd"], LIVE)]);

    for (const { envelope } of both) expect(envelope).toMatchObject({ data: SECOND_TOKEN });
    expect(provider.renewals()).toBe(1);
  });

  test("gives way to the token of a new sign-in", async () => {
    const provider = await startProvider();
    const cli = cliThat(async (token) => {
      const refused = await token();
      await login(client, [], { token: FOREIGN_TOKEN });
      return token({ refused });
    });
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({ data: FOREIGN_TOKEN });
    expect(provider.renewals()).toBe(0);
  });

  test("is AUTH_REQUIRED when the Sign-in is removed while the Run waits for its turn", async () => {
    const provider = await startProvider({
      revocation: { status: 200, body: {}, afterMs: LONG_ENOUGH_TO_MEET_MS },
    });
    const cli = cliThat(async (token) => {
      const refused = await token();
      const signingOut = client.run(LOGOUT);
      await until(() => provider.received.some(({ path }) => path === "/revoke"));
      const instead = token({ refused });
      await signingOut;
      return instead;
    });
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: `A sign-in is needed, and the Profile 'live' has none. ${HOW_TO_SIGN_IN}`,
      },
    });
    expect(provider.renewals()).toBe(0);
  });
});

describe("a refused token that cannot be replaced", () => {
  test("is AUTH_REQUIRED when the renewed one is refused too, and the Sign-in stays", async () => {
    const provider = await startProvider();
    const answers: string[] = [];
    const cli = cliThat(async (token) => {
      const second = await token({ refused: await token() });
      answers.push(await given(token({ refused: second })), await given(token()));
      return token({ refused: second });
    });
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], LIVE);
    const renewals = provider.renewals();
    const next = await client.run(["cmd"], LIVE);

    const message = `The service has refused the token of the Profile 'live', also after a renewal. ${HOW_TO_SIGN_IN}`;
    expect(envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", message, recovery: SIGN_IN_AGAIN },
    });
    expect(answers.slice(0, 2)).toEqual([message, message]);
    expect(renewals).toBe(1);
    expect(next.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED", message } });
    expect(provider.renewals()).toBe(2);
  });

  test.each<{ readonly how: string; readonly answer: Answer; readonly cause: string }>([
    { how: "closes the connection", answer: "drop", cause: "network" },
    { how: "is overloaded", answer: { status: 503, body: {} }, cause: "upstream" },
  ])(
    "is UNAVAILABLE when the server $how, is asked for once, and is not given again",
    async ({ answer, cause }) => {
      const provider = await startProvider({
        renewal: (renewal) => (renewal === 1 ? answer : undefined),
      });
      const answers: string[] = [];
      const cli = cliThat(async (token) => {
        const refused = await token();
        answers.push(await given(token({ refused })), await given(token()));
        return token({ refused });
      });
      const client = await signedInClient(provider, cli);

      const { envelope } = await client.run(["cmd"], LIVE);
      const renewals = provider.renewals();
      const next = await client.run(["cmd"], LIVE);

      expect(envelope).toMatchObject({ error: { code: "UNAVAILABLE", details: { cause } } });
      expect(answers.slice(0, 2)).not.toContain(ACCESS_TOKEN);
      expect(renewals).toBe(1);
      expect(next.envelope).toMatchObject({ data: THIRD_TOKEN });
    },
  );

  test("is not given by a renewal that was under way and got no answer", async () => {
    const { promise: released, resolve: release } = Promise.withResolvers<Answer>();
    const provider = await startProvider({ renewal: async () => released });
    const cli = cliThat(
      async (token) => {
        const renewing = given(token());
        await until(() => provider.renewals() === 1);
        const instead = given(token({ refused: ACCESS_TOKEN }));
        release("drop");
        return Promise.all([renewing, instead]);
      },
      { auth: false },
    );
    const client = await signedInClient(provider, cli);

    const { envelope } = await client.run(["cmd"], ABOUT_TO_EXPIRE);

    const noAnswer = `The connection to the sign-in server at ${provider.url} closed before its reply arrived (ECONNRESET)`;
    expect(envelope).toMatchObject({ data: [noAnswer, noAnswer] });
  });

  test("is AUTH_REQUIRED when the server has ended the sign-in, whose tokens are removed", async () => {
    const provider = await startProvider({ renewal: () => oauthError("invalid_grant") });
    const client = await signedInClient(provider, refusedOnce);

    const { envelope } = await client.run(["cmd"], LIVE);
    const next = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: `The server has ended the sign-in of the Profile 'live'. ${HOW_TO_SIGN_IN}`,
        recovery: SIGN_IN_AGAIN,
      },
    });
    expect(next.envelope).toMatchObject({
      error: { message: expect.stringContaining("has none") as unknown },
    });
    expect(provider.renewals()).toBe(1);
  });

  test("is AUTH_REQUIRED when the server gives the same one again, and the new refresh token is kept", async () => {
    const provider = await startProvider({
      renewal: (renewal) =>
        granted({ access_token: ACCESS_TOKEN, refresh_token: `refresh-${renewal}` }),
    });
    const client = await signedInClient(provider, refusedOnce);

    const { envelope } = await client.run(["cmd"], LIVE);
    await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(refreshTokensSentTo(provider)).toEqual([expect.any(String), "refresh-1"]);
  });

  test("is AUTH_REQUIRED when the server gave nothing to renew it with", async () => {
    const provider = await startProvider({ token: () => granted({ refresh_token: undefined }) });
    const client = await signedInClient(provider, refusedOnce);

    const { envelope } = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: `The service has refused the token of the Profile 'live', and the server gave nothing to renew it with. ${HOW_TO_SIGN_IN}`,
        recovery: SIGN_IN_AGAIN,
      },
    });
    expect(provider.renewals()).toBe(0);
  });

  test("is AUTH_REQUIRED when a person gave it, and the Sign-in stays", async () => {
    const provider = await startProvider();
    const client = clientOf(refusedOnce);
    await setProfile(client, "live", provider.url);
    await login(client, [], { token: ACCESS_TOKEN });

    const { envelope } = await client.run(["cmd"]);
    const shown = await client.run(["self", "profile", "show"]);

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: `The service has refused the token of the Profile 'live', and one that a person gave cannot be renewed. ${HOW_TO_SIGN_IN}`,
        recovery: SIGN_IN_AGAIN,
      },
    });
    expect(shown.envelope).toMatchObject({ data: { signIn: { source: "profile" } } });
    expect(provider.renewals()).toBe(0);
  });

  test("is AUTH_REQUIRED without a command when it came from the environment", async () => {
    const provider = await startProvider();
    const client = await signedInClient(provider, refusedOnce);
    const env = { POD_YARD_TOKEN: ACCESS_TOKEN, POD_YARD_URL: provider.url };

    const { envelope } = await client.run(["cmd"], { env });

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message:
          "The service has refused the token. The token came from POD_YARD_TOKEN, so ask the user to set that variable to another one",
      },
    });
    expect(envelope).toHaveProperty("error.recovery", { strategy: "manual" });
    expect(provider.renewals()).toBe(0);
  });

  test("needs a person when nothing can be stored, and no renewal is sent", async () => {
    const config = await tempDir();
    const provider = await startProvider();
    const env = { POD_YARD_CONFIG_DIR: config };
    const client = await signedInClient(provider, refusedOnce, { env });
    const lock = join(config, "sign-in-turns", "live.lock");
    await chmod(lock, READ_ONLY_FILE);

    const { envelope } = await client.run(["cmd"], LIVE);
    const renewals = provider.renewals();
    await chmod(lock, WRITABLE_FILE);
    const writable = await client.run(["cmd"], LIVE);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining(`Could not write ${lock}`) as unknown,
      },
    });
    expect(renewals).toBe(0);
    expect(writable.envelope).toMatchObject({ data: SECOND_TOKEN });
  });
});

test("a Run that is stopped while a refused token is renewed stores the new one", async () => {
  const interrupt = Promise.withResolvers<(signal: Interrupt) => void>();
  const provider = await startProvider({
    renewal: async () => {
      (await interrupt.promise)("SIGINT");
      return undefined;
    },
  });
  let refuses = true;
  const cli = cliThat(async (token) => {
    const first = await token();
    return refuses ? token({ refused: first }) : first;
  });
  const client = await signedInClient(provider, cli);

  const { envelope } = await client.run(["cmd"], { ...LIVE, interrupts: interrupt.resolve });
  refuses = false;
  const next = await client.run(["cmd"], LIVE);

  expect(envelope).toMatchObject({ error: { code: "CANCELLED" } });
  expect(next.envelope).toMatchObject({ data: SECOND_TOKEN });
  expect(provider.renewals()).toBe(1);
});
