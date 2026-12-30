import { describe, expect, test } from "vitest";
import { z } from "zod";

import { type Cli, collection, defineCli, fail } from "../../index.ts";
import type { GiveToken } from "../definition/auth.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { deviceClient, deviceCli, startProvider } from "./tests/provider.ts";
import { cliWith, clientOf, setProfile, TOKEN } from "./tests/service.ts";

const SERVER = "https://pods.example";
const SAYS = "The service does not accept the token";

const refusedByService = () => fail("AUTH_REQUIRED", { message: SAYS });

const refuses: LoadedCommand = {
  description: "Work",
  output: z.unknown(),
  execution: { effect: "write", idempotency: "none" },
  errors: ["AUTH_REQUIRED"],
  auth: false,
  run: refusedByService,
};

function withCommand(command: LoadedCommand): Pick<Cli, "commands"> {
  return { commands: { cmd: async () => ({ input: command.input, default: command }) } };
}

const plans: LoadedCommand = { ...refuses, planOutput: z.null(), plan: refusedByService };

const lists: LoadedCommand = {
  ...refuses,
  execution: { effect: "read" },
  output: collection(z.object({ id: z.string() })),
};

const refusingFactory: Pick<Cli, "deps"> = {
  deps: { errors: ["AUTH_REQUIRED"], load: async () => ({ default: refusedByService }) },
};

const LOGIN = {
  strategy: "manual",
  command: "pod-yard self auth login --profile live",
  argv: ["pod-yard", "self", "auth", "login", "--profile", "live"],
};

const viewSchema = z.object({
  token: z.custom<GiveToken>((value) => typeof value === "function"),
});

const RUN_LOGIN = `Run '${LOGIN.command}' and show the user the link that it returns`;

describe("an AUTH_REQUIRED that the app returns without a command", () => {
  test.each([
    { from: "a handler", command: refuses, rest: {}, outcome: "not_applied" },
    { from: "a plan", command: plans, rest: {}, outcome: "not_applied" },
    { from: "a page", command: lists, rest: {}, outcome: "not_applied" },
    {
      from: "the Dependencies factory",
      command: refuses,
      rest: refusingFactory,
      outcome: "not_started",
    },
  ])("names the login of the Profile, from $from", async ({ command, rest, outcome }) => {
    const provider = await startProvider();
    const cli = { ...deviceCli(), ...withCommand(command), ...rest };
    const client = await deviceClient(provider, cli);
    await setProfile(client, "staging", provider.url);

    const { envelope } = await client.run(["cmd", "--profile", "live"]);
    const login = await client.run(LOGIN.argv.slice(1));

    expect(envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", message: SAYS, outcome, recovery: LOGIN },
    });
    expect(login.envelope).toMatchObject({ ok: true, data: { profile: "live" } });
  });

  test("names the variable for one call too when the Run has no Profile", async () => {
    const client = clientOf({ ...deviceCli(), ...withCommand(refuses) });

    const { envelope } = await client.run(["cmd"], { env: { POD_YARD_URL: SERVER } });

    expect(envelope).toMatchObject({
      error: {
        message: `${SAYS}. The user can also set POD_YARD_TOKEN for one call`,
        recovery: { strategy: "manual", command: "pod-yard self auth login" },
      },
    });
  });

  test("names the variable that has to be replaced, and no command", async () => {
    const client = clientOf({ ...deviceCli(), ...withCommand(refuses) });
    const env = { POD_YARD_TOKEN: TOKEN, POD_YARD_URL: SERVER };

    const { envelope } = await client.run(["cmd"], { env });

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: `${SAYS}. The token came from POD_YARD_TOKEN, so ask the user to set that variable to another one`,
      },
    });
    expect(envelope).toHaveProperty("error.recovery", { strategy: "manual" });
  });

  test("says how to give a token when the CLI has no other method", async () => {
    const says = "The service said no.";
    const command = { ...refuses, run: () => fail("AUTH_REQUIRED", { message: says }) };
    const client = clientOf(cliWith(withCommand(command)));
    await setProfile(client, "live", SERVER);

    const { envelope } = await client.run(["cmd"]);

    expect(envelope).toMatchObject({
      error: {
        message: `${says} Ask the user to put an access token in a file and give its path to '${LOGIN.command} --token-file <path>'`,
        recovery: LOGIN,
      },
    });
  });
});

describe("an AUTH_REQUIRED that the app returns", () => {
  test("keeps the command that the app names, and says in the message how to sign in", async () => {
    const command: LoadedCommand = {
      ...refuses,
      run: () => fail("AUTH_REQUIRED", { message: SAYS, command: suggestion("cmd", {}) }),
    };
    const client = clientOf({ ...deviceCli(), ...withCommand(command) });
    await setProfile(client, "live", SERVER);

    const { envelope } = await client.run(["cmd"]);

    expect(envelope).toMatchObject({
      error: {
        message: `${SAYS}. ${RUN_LOGIN}`,
        recovery: { strategy: "manual", command: "pod-yard cmd --profile live" },
      },
    });
  });

  test.each([
    { signedInBy: "a Profile", cli: deviceCli(), env: {}, advice: RUN_LOGIN },
    {
      signedInBy: "the variable",
      cli: deviceCli(),
      env: { POD_YARD_TOKEN: TOKEN, POD_YARD_URL: SERVER },
      advice:
        "The token came from POD_YARD_TOKEN, so ask the user to set that variable to another one",
    },
    {
      signedInBy: "a token of a Profile",
      cli: cliWith({}),
      env: {},
      advice: `Ask the user to put an access token in a file and give its path to '${LOGIN.command} --token-file <path>'`,
    },
  ])(
    "says in the message how to sign in when the strategy is another, signed in by $signedInBy",
    async ({ cli, env, advice }) => {
      const command: LoadedCommand = {
        ...refuses,
        run: () => fail("AUTH_REQUIRED", { message: SAYS, outcome: "partial" }),
      };
      const client = clientOf({ ...cli, ...withCommand(command) });
      await setProfile(client, "live", SERVER);

      const { envelope } = await client.run(["cmd"], { env });

      expect(envelope).toMatchObject({ error: { message: `${SAYS}. ${advice}` } });
      expect(envelope).toHaveProperty("error.recovery", { strategy: "reconcile" });
    },
  );

  test("says once how to sign in when its message is that of the error of token()", async () => {
    const command: LoadedCommand = {
      ...refuses,
      run: async ({ deps }) => {
        try {
          return await viewSchema.parse(deps).token();
        } catch (error) {
          const why = z.instanceof(Error).parse(error).message;
          return fail("AUTH_REQUIRED", { message: `Created the Show. ${why}`, outcome: "partial" });
        }
      },
    };
    const deps = { load: async () => ({ default: (view: object) => view }) };
    const client = clientOf({ ...deviceCli(), ...withCommand(command), deps });
    await setProfile(client, "live", SERVER);

    const { envelope } = await client.run(["cmd"]);

    expect(envelope).toHaveProperty("error", {
      code: "AUTH_REQUIRED",
      message: `Created the Show. A sign-in is needed, and the Profile 'live' has none. ${RUN_LOGIN}`,
      outcome: "partial",
      recovery: { strategy: "reconcile" },
    });
  });

  test("stays as it is on a CLI without auth", async () => {
    const client = clientOf(defineCli({ name: "pod-yard", ...withCommand(refuses) }));

    const { envelope } = await client.run(["cmd"], { env: { POD_YARD_TOKEN: TOKEN } });

    expect(envelope).toMatchObject({ error: { message: SAYS } });
    expect(envelope).toHaveProperty("error.recovery", { strategy: "manual" });
  });
});
