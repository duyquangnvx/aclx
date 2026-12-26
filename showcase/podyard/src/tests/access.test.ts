import { dirname } from "node:path";

import { describe, expect, test } from "vitest";

import { ACCOUNTS, recording } from "./episodes.ts";
import { META, start, TOKEN } from "./start.ts";

const EXPECTED_URL = "(expected: The Podcast service's URL, such as https://podcasts.example.com)";
const EXPECTED_TIMEOUT =
  "(expected: How long to wait for a reply, in milliseconds from 1 to 120000; 25000 when unset)";
const ASK =
  "Ask the user to correct the environment, or to give the value to 'podyard self profile set <profile>' instead";
const NO_URL = `PODYARD_URL is not set ${EXPECTED_URL}. ${ASK}`;
const NO_TOKEN =
  "A sign-in is needed, and there is none. Ask the user to put an access token in a file and give its path to 'podyard self auth login --token-file <path>', or to set PODYARD_TOKEN for one call";
const BAD_TOKEN =
  "A sign-in is needed, and PODYARD_TOKEN holds a character that no access token has, such as a line break. Ask the user to set it to an access token";

const LOGIN = {
  strategy: "manual",
  command: "podyard self auth login",
  argv: ["podyard", "self", "auth", "login"],
};

const CREATE = ["show", "create", "--title", "Night Trains", "--description", "Sleeper cars"];

describe("the environment", () => {
  test.each([
    { problem: "is missing", url: undefined, message: NO_URL },
    { problem: "is empty", url: "", message: NO_URL },
    {
      problem: "is not a URL",
      url: "podcasts.example.com",
      message: `PODYARD_URL is wrong: Expected an http or https URL ${EXPECTED_URL}. ${ASK}`,
    },
    {
      problem: "is not an http URL",
      url: "ftp://podcasts.example.com",
      message: `PODYARD_URL is wrong: Expected an http or https URL ${EXPECTED_URL}. ${ASK}`,
    },
  ])("a service URL that $problem needs the user to act", async ({ url, message }) => {
    const { podyard } = await start();

    const { envelope, exitCode } = await podyard.run(CREATE, {
      env: { PODYARD_TOKEN: TOKEN, ...(url === undefined ? {} : { PODYARD_URL: url }) },
    });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "USER_ACTION_REQUIRED",
        message,
        outcome: "not_started",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
  });

  test.each([
    { problem: "is missing", token: undefined, message: NO_TOKEN, recovery: LOGIN },
    { problem: "is empty", token: "", message: NO_TOKEN, recovery: LOGIN },
    {
      problem: "cannot be sent in a header",
      token: "token\nana",
      message: BAD_TOKEN,
      recovery: { strategy: "manual" },
    },
  ])("a token that $problem needs a sign-in, and nothing is sent", async (row) => {
    const { token, message, recovery } = row;
    const { service, podyard } = await start();

    const { envelope, exitCode } = await podyard.run(CREATE, {
      env: { PODYARD_URL: service.url, ...(token === undefined ? {} : { PODYARD_TOKEN: token }) },
    });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "AUTH_REQUIRED",
        message,
        outcome: "not_started",
        recovery,
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
    expect(service.writes()).toEqual([]);
  });

  test.each([
    { timeout: "soon", wrong: "Expected a number, got 'soon'" },
    { timeout: "0", wrong: "Too small: expected number to be >=1" },
    { timeout: "1.5", wrong: "Invalid input: expected int, received number" },
    { timeout: "120001", wrong: "Too big: expected number to be <=120000" },
  ])("a timeout of $timeout needs the user to act", async ({ timeout, wrong }) => {
    const { service, podyard } = await start({ env: { PODYARD_TIMEOUT_MS: timeout } });

    const { envelope, exitCode } = await podyard.run(CREATE);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "USER_ACTION_REQUIRED",
        message: `PODYARD_TIMEOUT_MS is wrong: ${wrong} ${EXPECTED_TIMEOUT}. ${ASK}`,
        outcome: "not_started",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
    expect(service.writes()).toEqual([]);
  });

  test("a wrong URL and a wrong timeout are reported together", async () => {
    const { podyard } = await start();

    const { envelope } = await podyard.run(CREATE, { env: { PODYARD_TIMEOUT_MS: "soon" } });

    expect(envelope).toMatchObject({
      error: {
        message: `PODYARD_URL is not set ${EXPECTED_URL}; PODYARD_TIMEOUT_MS is wrong: Expected a number, got 'soon' ${EXPECTED_TIMEOUT}. ${ASK}`,
      },
    });
  });

  test("an empty timeout counts as unset", async () => {
    const { podyard } = await start({ env: { PODYARD_TIMEOUT_MS: "" } });

    const { exitCode } = await podyard.run(CREATE);

    expect(exitCode).toBe(0);
  });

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
      error: {
        code: "USER_ACTION_REQUIRED",
        message: NO_URL,
        outcome: "not_started",
        recovery: { strategy: "manual" },
      },
      exit: 1,
    },
    {
      problem: "no token",
      settings: { PODYARD_URL: "http://127.0.0.1:1" },
      error: {
        code: "AUTH_REQUIRED",
        message: NO_TOKEN,
        outcome: "not_started",
        recovery: LOGIN,
      },
      exit: 3,
    },
  ])("fails before it sends anything with $problem", async ({ settings, error, exit }) => {
    const { audio } = await recording();
    const { podyard } = await start();

    const { envelope, exitCode } = await podyard.run([...command.split(" "), ...args], {
      cwd: dirname(audio),
      env: settings,
    });

    expect(envelope).toEqual({ ok: false, error, meta: META });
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
