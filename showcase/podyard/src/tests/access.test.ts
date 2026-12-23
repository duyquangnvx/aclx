import { dirname } from "node:path";

import { describe, expect, test } from "vitest";

import { ACCOUNTS, recording } from "./episodes.ts";
import { META, start, TOKEN } from "./start.ts";

const URL_MESSAGE =
  "PODYARD_URL does not hold the Podcast service's URL, such as https://podcasts.example.com. Ask the user for it";
const TOKEN_MESSAGE = "PODYARD_TOKEN does not hold an account's token. Ask the user for one";
const TIMEOUT_MESSAGE =
  "PODYARD_TIMEOUT_MS is not a whole number of milliseconds from 1 to 120000. Ask the user to correct or unset it";

const CREATE = ["show", "create", "--title", "Night Trains", "--description", "Sleeper cars"];

describe("the environment", () => {
  test.each([
    { problem: "is missing", url: undefined },
    { problem: "is empty", url: "" },
    { problem: "is not an http URL", url: "podcasts.example.com" },
  ])("a service URL that $problem needs the user to act", async ({ url }) => {
    const { podyard } = await start();

    const { envelope, exitCode } = await podyard.run(CREATE, {
      env: { PODYARD_TOKEN: TOKEN, ...(url === undefined ? {} : { PODYARD_URL: url }) },
    });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "USER_ACTION_REQUIRED",
        message: URL_MESSAGE,
        outcome: "not_started",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
  });

  test.each([
    { problem: "is missing", token: undefined },
    { problem: "is empty", token: "" },
    { problem: "cannot be sent in a header", token: "token\nana" },
  ])("a token that $problem needs a sign-in, and nothing is sent", async ({ token }) => {
    const { service, podyard } = await start();

    const { envelope, exitCode } = await podyard.run(CREATE, {
      env: { PODYARD_URL: service.url, ...(token === undefined ? {} : { PODYARD_TOKEN: token }) },
    });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "AUTH_REQUIRED",
        message: TOKEN_MESSAGE,
        outcome: "not_started",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
    expect(service.writes()).toEqual([]);
  });

  test.each(["soon", "0", "1.5", "120001"])(
    "a timeout of %j needs the user to act",
    async (timeout) => {
      const { service, podyard } = await start({ env: { PODYARD_TIMEOUT_MS: timeout } });

      const { envelope, exitCode } = await podyard.run(CREATE);

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "USER_ACTION_REQUIRED",
          message: TIMEOUT_MESSAGE,
          outcome: "not_started",
          recovery: { strategy: "manual" },
        },
        meta: META,
      });
      expect(exitCode).toBe(1);
      expect(service.writes()).toEqual([]);
    },
  );

  test("the service's URL may end in a slash", async () => {
    const { service, podyard } = await start();

    const { exitCode } = await podyard.run(CREATE, {
      env: { PODYARD_URL: `${service.url}/`, PODYARD_TOKEN: TOKEN },
    });

    expect(exitCode).toBe(0);
    expect(service.writes()).toHaveLength(1);
  });
});

describe.each([
  { command: "show announce", args: ["show_tide", "--message=Hello", "--yes"] },
  { command: "show create", args: ["--title=Night Trains", "--description=Sleeper cars"] },
  { command: "show get", args: ["show_tide"] },
  { command: "show list", args: [] },
  { command: "episode delete", args: ["episode_draft", "--yes"] },
  { command: "episode download", args: ["episode_ferry"] },
  { command: "episode get", args: ["episode_ferry"] },
  {
    command: "episode import",
    args: ['--episodes=[{"title":"Night crossing","description":"","audio":"ferry.mp3"}]'],
  },
  { command: "episode list", args: [] },
  {
    command: "episode publish",
    args: ["ferry.mp3", "--title=Night crossing", "--description=", "--show=show_tide"],
  },
  { command: "episode transcript", args: ["episode_ferry"] },
  { command: "episode update", args: ["episode_draft", "--title=Neap tide"] },
])("$command without access", ({ command, args }) => {
  test.each([
    {
      problem: "no service URL",
      settings: { PODYARD_TOKEN: TOKEN },
      error: { code: "USER_ACTION_REQUIRED", message: URL_MESSAGE, outcome: "not_started" },
      exit: 1,
    },
    {
      problem: "no token",
      settings: { PODYARD_URL: "http://127.0.0.1:1" },
      error: { code: "AUTH_REQUIRED", message: TOKEN_MESSAGE, outcome: "not_started" },
      exit: 3,
    },
  ])("fails before it sends anything with $problem", async ({ settings, error, exit }) => {
    const { audio } = await recording();
    const { podyard } = await start();

    const { envelope, exitCode } = await podyard.run([...command.split(" "), ...args], {
      cwd: dirname(audio),
      env: settings,
    });

    expect(envelope).toEqual({
      ok: false,
      error: { ...error, recovery: { strategy: "manual" } },
      meta: META,
    });
    expect(exitCode).toBe(exit);
  });

  test("changes nothing with a token that the service rejects", async () => {
    const { audio } = await recording();
    const { service, podyard } = await start({
      accounts: ACCOUNTS,
      env: { PODYARD_TOKEN: "token-old" },
    });

    const { envelope, exitCode } = await podyard.run([...command.split(" "), ...args], {
      cwd: dirname(audio),
    });

    expect(envelope).toMatchObject({
      ok: false,
      error: { code: "AUTH_REQUIRED", outcome: "not_applied", recovery: { strategy: "manual" } },
    });
    expect(exitCode).toBe(3);
    expect(service.writes()).toEqual([]);
  });
});
