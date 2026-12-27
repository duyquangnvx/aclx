import { describe, expect, test } from "vitest";
import { z } from "zod";

import { testCli } from "../../testing.ts";
import {
  clientWith,
  cliWith,
  LIVE,
  show,
  settings,
  STAGING,
  tempDir,
  write,
} from "./tests/profiles.ts";

describe("a Run", () => {
  test("uses the Profile that --profile names", async () => {
    const client = await clientWith({
      live: ["--url", LIVE],
      staging: ["--url", STAGING, "--timeout-ms", "10"],
    });

    const result = await client.run(["cmd", "--profile", "staging"]);

    expect(result.envelope).toEqual({
      ok: true,
      data: { url: STAGING, timeoutMs: 10 },
      meta: {
        runId: expect.any(String) as unknown,
        durationMs: 0,
        warnings: [],
        profile: "staging",
      },
    });
  });

  const both = { live: ["--url", LIVE], staging: ["--url", STAGING] };

  test.each([
    {
      by: "--profile, whatever the variable and the only one are",
      profiles: both,
      argv: ["--profile=live"],
      env: { POD_YARD_PROFILE: "staging" },
      profile: "live",
      url: LIVE,
    },
    {
      by: "the variable, when several exist",
      profiles: both,
      argv: [],
      env: { POD_YARD_PROFILE: "staging" },
      profile: "staging",
      url: STAGING,
    },
    {
      by: "there being no other, when the variable is empty",
      profiles: { live: both.live },
      argv: [],
      env: { POD_YARD_PROFILE: "" },
      profile: "live",
      url: LIVE,
    },
  ])("uses the Profile decided by $by", async ({ profiles, argv, env, profile, url }) => {
    const client = await clientWith(profiles);

    const result = await client.run(["cmd", ...argv], { env });

    expect(result.envelope).toMatchObject({ ok: true, data: { url }, meta: { profile } });
  });

  test("uses no Profile when there is none", async () => {
    const client = await clientWith({});

    const result = await client.run(["cmd"], { env: { POD_YARD_URL: LIVE } });

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { url: LIVE, timeoutMs: 25_000 },
      meta: { profile: null },
    });
  });

  test.each([
    {
      problem: "that several exist and none is named",
      profiles: both,
      argv: [],
      env: {},
      error: {
        code: "AMBIGUOUS",
        message: "More than one Profile exists: live, staging. Name one with --profile",
        recovery: { strategy: "correct_input" },
        details: { candidates: ["live", "staging"] },
      },
    },
    {
      problem: "that --profile names none, also with an only one",
      profiles: { live: both.live },
      argv: ["--profile", "stagin"],
      env: { POD_YARD_PROFILE: "live" },
      error: {
        code: "NOT_FOUND",
        message: "No Profile is called 'stagin', which --profile names. There are: live",
        recovery: { strategy: "none" },
      },
    },
    {
      problem: "that the variable names none",
      profiles: { live: both.live },
      argv: [],
      env: { POD_YARD_PROFILE: "stagin" },
      error: {
        code: "NOT_FOUND",
        message: "No Profile is called 'stagin', which POD_YARD_PROFILE names. There are: live",
        recovery: { strategy: "none" },
      },
    },
    {
      problem: "that --profile names one before any exists",
      profiles: {},
      argv: ["--profile="],
      env: {},
      error: {
        code: "NOT_FOUND",
        message:
          "No Profile is called '', which --profile names. There are none yet; 'pod-yard self profile set <profile>' creates one",
        recovery: { strategy: "none" },
      },
    },
  ])("reports $problem before it starts", async ({ profiles, argv, env, error }) => {
    const client = await clientWith(profiles, cliWith({ cmd: write }));

    const result = await client.run(["cmd", ...argv], { env });

    expect(result.envelope).toEqual({
      ok: false,
      error: { ...error, outcome: "not_started" },
      meta: {
        runId: expect.any(String) as unknown,
        durationMs: 0,
        warnings: [],
        profile: null,
      },
    });
    expect(result.exitCode).toBe(1);
  });
});

describe("the values of a Profile", () => {
  test("give way to a variable, one Setting at a time", async () => {
    const client = await clientWith({ live: ["--url", LIVE, "--timeout-ms", "10"] });

    const result = await client.run(["cmd"], { env: { POD_YARD_TIMEOUT_MS: "20" } });

    expect(result.envelope).toMatchObject({ ok: true, data: { url: LIVE, timeoutMs: 20 } });
  });

  test("are stored as they were given, and transformed for each Run", async () => {
    const shape = { host: z.url().transform((text) => new URL(text).host) };
    const client = await clientWith({}, cliWith({ cmd: show }, shape));

    const set = await client.run(["self", "profile", "set", "live", "--host", LIVE]);
    const result = await client.run(["cmd"]);

    expect(set.envelope).toMatchObject({ data: { settings: { host: LIVE } } });
    expect(result.envelope).toMatchObject({ ok: true, data: { host: "live.example" } });
  });

  const tighter = { ...settings, timeoutMs: z.number().min(100) };

  test.each([
    {
      problem: "a value that no longer fits its Setting",
      profile: ["--url", LIVE, "--timeout-ms", "10"],
      env: {},
      message:
        "'timeoutMs' in the Profile 'live' is wrong: Too small: expected number to be >=100 (expected: a number). Ask the user for the right value, and give it to 'pod-yard self profile set live'",
    },
    {
      problem: "a wrong variable that wins over a good value",
      profile: ["--url", LIVE, "--timeout-ms", "200"],
      env: { POD_YARD_TIMEOUT_MS: "20" },
      message:
        "POD_YARD_TIMEOUT_MS is wrong: Too small: expected number to be >=100 (expected: a number). Ask the user to correct the environment, or to give the value to 'pod-yard self profile set live' instead",
    },
    {
      problem: "a value that neither the Profile nor a variable gives",
      profile: ["--timeout-ms", "200"],
      env: {},
      message:
        "POD_YARD_URL is not set, and neither is 'url' in the Profile 'live' (expected: The service's URL). Ask the user to correct the environment, or to give the value to 'pod-yard self profile set live' instead",
    },
  ])("fail the Run with $problem, naming its source", async ({ profile, env, message }) => {
    const home = await tempDir();
    await clientWith({ live: profile }, cliWith({ cmd: show }), { home });
    const upgraded = testCli(cliWith({ cmd: show }, tighter), { home });

    const result = await upgraded.run(["cmd"], { env });

    expect(result.envelope).toMatchObject({
      error: { code: "USER_ACTION_REQUIRED", message, outcome: "not_started" },
      meta: { profile: "live" },
    });
  });
});
