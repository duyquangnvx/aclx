import { join } from "node:path";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { clientWith, cliWith, LIVE, settings, show, STAGING } from "./tests/profiles.ts";

describe("self profile set", () => {
  test("creates a Profile, then changes only the values given", async () => {
    const client = await clientWith({});

    const created = await client.run(["self", "profile", "set", "eu-1", "--url", LIVE]);
    const changed = await client.run(["self", "profile", "set", "eu-1", "--timeout-ms", "10"]);

    expect(created.envelope).toEqual({
      ok: true,
      data: { profile: "eu-1", created: true, settings: { url: LIVE } },
      meta: expect.objectContaining({ profile: null }) as unknown,
    });
    expect(changed.envelope).toMatchObject({
      data: { profile: "eu-1", created: false, settings: { url: LIVE, timeoutMs: 10 } },
    });
  });

  test("removes a value that the Input document gives as null", async () => {
    const client = await clientWith({ live: ["--url", LIVE, "--timeout-ms", "10"] });
    const stdin = JSON.stringify({ timeoutMs: null });

    const result = await client.run(["self", "profile", "set", "live", "--input", "-"], { stdin });

    expect(result.envelope).toMatchObject({ ok: true, data: { settings: { url: LIVE } } });
    expect(result.envelope).not.toHaveProperty("data.settings.timeoutMs");
  });

  test.each([
    { name: "Staging", why: "a capital" },
    { name: "eu_1", why: "an underscore" },
    { name: "../live", why: "a path" },
    { name: "", why: "nothing" },
  ])("refuses a name with $why", async ({ name }) => {
    const client = await clientWith({});

    const set = await client.run(["self", "profile", "set", name, "--url", LIVE]);
    const list = await client.run(["self", "profile", "list"]);

    expect(set).toMatchObject({
      exitCode: 2,
      envelope: {
        error: {
          code: "INVALID_INPUT",
          outcome: "not_started",
          issues: [
            {
              path: ["profile"],
              kind: "invalid",
              message: "argument <profile>: Expected only lower-case letters, digits and '-'",
            },
          ],
        },
      },
    });
    expect(list.envelope).toMatchObject({ ok: true, data: [] });
  });

  test("refuses a value that does not fit its Setting, and changes nothing", async () => {
    const client = await clientWith({ live: ["--url", LIVE] });

    const result = await client.run([
      "self",
      "profile",
      "set",
      "live",
      "--url=live.example",
      "--timeout-ms=soon",
    ]);
    const list = await client.run(["self", "profile", "list"]);

    expect(result.envelope).toMatchObject({
      error: {
        code: "INVALID_INPUT",
        issues: [
          { path: ["timeoutMs"], message: "--timeout-ms: Expected a number, got 'soon'" },
          { path: ["url"], message: "--url: Invalid URL" },
        ],
      },
    });
    expect(list.envelope).toMatchObject({ data: [{ settings: { url: LIVE } }] });
  });

  test("describes a flag for each Setting as the Setting is declared, without its default", async () => {
    const region = z.enum(["eu", "us"]).default("eu").describe("Where the data is");
    const verify = z.boolean().default(true);
    const client = await clientWith({}, cliWith({ cmd: show }, { ...settings, region, verify }));

    const help = await client.run(["self", "profile", "set", "--help"]);
    const schema = await client.run(["self", "profile", "set", "--schema"]);

    expect(help.stdout).toContain(
      [
        "Usage: pod-yard self profile set <profile> [options]",
        "",
        "Arguments:",
        "  <profile>  string; The name of the Profile",
        "",
        "Options:",
        "  --url <string>          The service's URL",
        `  --timeout-ms <integer>  How long to wait; from 1 to ${Number.MAX_SAFE_INTEGER}`,
        "  --region <eu|us>        Where the data is",
        "  --verify                --no-verify to turn off",
      ].join("\n"),
    );
    expect(schema.envelope).toMatchObject({
      ok: true,
      data: {
        input: { required: ["profile"] },
        errors: expect.arrayContaining(["USER_ACTION_REQUIRED"]) as unknown,
      },
    });
  });

  test.each([
    ["the schema of a Setting", (region: z.ZodType) => region, "--region <eu|us>"],
    ["the schema inside .nullable()", (region: z.ZodType) => region.nullable(), "--region <eu|us>"],
    [
      "a member of a union",
      (region: z.ZodType) => z.union([region, z.literal("asia")]),
      "--region <string>",
    ],
  ])("takes and describes a Setting when %s has an id", async (where, declared, form) => {
    const schema = z.enum(["eu", "us"]).meta({ id: `profiles/${where}` });
    const region = declared(schema).describe("Where the data is");
    const client = await clientWith({}, cliWith({ cmd: show }, { region }));

    const help = await client.run(["self", "profile", "set", "--help"]);
    const contract = await client.run(["self", "profile", "set", "--schema"]);
    const set = await client.run(["self", "profile", "set", "live", "--region", "eu"]);

    expect(help.stdout).toContain(`  ${form}  Where the data is\n`);
    expect(contract.envelope).toMatchObject({ ok: true });
    expect(JSON.stringify(contract.envelope)).not.toContain("$ref");
    expect(set.envelope).toMatchObject({ ok: true, data: { settings: { region: "eu" } } });
  });
});

describe("self profile list", () => {
  test("gives the names, sorted, and the stored values", async () => {
    const client = await clientWith({
      staging: ["--url", STAGING],
      live: ["--url", LIVE, "--timeout-ms", "10"],
      bare: [],
    });

    const result = await client.run(["self", "profile", "list"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: [
        { profile: "bare", settings: {} },
        { profile: "live", settings: { url: LIVE, timeoutMs: 10 } },
        { profile: "staging", settings: { url: STAGING } },
      ],
      meta: { profile: null },
    });
  });
});

describe("self profile show", () => {
  test("gives the Profile, what decided it, and each value with its source", async () => {
    const shape = { ...settings, team: z.string().optional() };
    const client = await clientWith(
      { live: ["--url", LIVE], staging: ["--url", STAGING] },
      cliWith({ cmd: show }, shape),
    );
    const env = { POD_YARD_PROFILE: "live", POD_YARD_TIMEOUT_MS: "20" };

    const result = await client.run(["self", "profile", "show"], { env });

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        profile: "live",
        chosenBy: "variable",
        problem: null,
        settings: {
          url: { value: LIVE, source: "profile", variable: "POD_YARD_URL", problem: null },
          timeoutMs: {
            value: 20,
            source: "variable",
            variable: "POD_YARD_TIMEOUT_MS",
            problem: null,
          },
          team: { value: null, source: null, variable: "POD_YARD_TEAM", problem: null },
        },
      },
      meta: { profile: "live" },
    });
  });

  test.each([
    { argv: ["--profile", "staging"], profile: "staging", chosenBy: "flag" },
    { argv: ["--profile=live"], profile: "live", chosenBy: "flag" },
  ])("takes --profile in $argv", async ({ argv, profile, chosenBy }) => {
    const client = await clientWith({ live: ["--url", LIVE], staging: ["--url", STAGING] });

    const result = await client.run(["self", "profile", "show", ...argv]);

    expect(result.envelope).toMatchObject({ ok: true, data: { profile, chosenBy } });
  });

  test("says that an only Profile decided", async () => {
    const client = await clientWith({ live: ["--url", LIVE] });

    const result = await client.run(["self", "profile", "show"]);

    expect(result.envelope).toMatchObject({
      data: {
        profile: "live",
        chosenBy: "only",
        settings: { timeoutMs: { value: 25_000, source: "default" } },
      },
    });
  });

  test("gives the defaults that a command gets, also behind a transform", async () => {
    const shape = {
      retries: z
        .string()
        .transform((text) => text.length)
        .default(5),
      region: z
        .string()
        .default("eu")
        .transform((name) => `https://${name}.example`),
      mode: z
        .string()
        .optional()
        .transform((mode) => mode ?? "safe"),
      since: z
        .string()
        .transform((text) => new Date(text))
        .default(() => new Date(0)),
      team: z.string().optional(),
    };
    const cli = cliWith({ cmd: { ...show, output: z.object({ retries: z.number() }) } }, shape);
    const client = await clientWith({}, cli);

    const run = await client.run(["cmd"]);
    const shown = await client.run(["self", "profile", "show"]);

    expect(run.envelope).toMatchObject({ ok: true, data: { retries: 5 } });
    expect(shown.envelope).toMatchObject({
      data: {
        settings: {
          retries: { value: 5, source: "default", problem: null },
          region: { value: "eu", source: "default", problem: null },
          mode: { value: "safe", source: "default", problem: null },
          since: { value: null, source: "default", problem: null },
          team: { value: null, source: null, problem: null },
        },
      },
    });
  });

  test("says why no Profile can be chosen, in the words of a Run", async () => {
    const client = await clientWith({ live: ["--url", LIVE], staging: ["--url", STAGING] });

    const several = await client.run(["self", "profile", "show"]);
    const missing = await client.run(["self", "profile", "show", "--profile", "prod"]);

    expect(several).toMatchObject({
      exitCode: 0,
      envelope: {
        data: {
          profile: null,
          chosenBy: null,
          problem: {
            code: "AMBIGUOUS",
            message: "More than one Profile exists: live, staging. Name one with --profile",
          },
          settings: {
            url: { value: null, source: null, problem: "Required, but nothing gives it a value" },
          },
        },
        meta: { profile: null },
      },
    });
    expect(missing).toMatchObject({
      exitCode: 0,
      envelope: { data: { profile: null, problem: { code: "NOT_FOUND" } } },
    });
  });

  test("shows a wrong value beside what is wrong with it", async () => {
    const client = await clientWith({});
    const env = { POD_YARD_URL: LIVE, POD_YARD_TIMEOUT_MS: "soon" };

    const result = await client.run(["self", "profile", "show"], { env });

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        profile: null,
        problem: null,
        settings: {
          url: { value: LIVE, source: "variable", problem: null },
          timeoutMs: {
            value: "soon",
            source: "variable",
            problem: "Expected a number, got 'soon'",
          },
        },
      },
    });
  });
});

describe("self profile delete", () => {
  test("needs --yes, and then removes the Profile", async () => {
    const client = await clientWith({ live: ["--url", LIVE], staging: ["--url", STAGING] });

    const unconfirmed = await client.run(["self", "profile", "delete", "live"]);
    const before = await client.run(["self", "profile", "list", "--fields", "profile"]);
    const deleted = await client.run(["self", "profile", "delete", "live", "--yes"]);
    const after = await client.run(["self", "profile", "list", "--fields", "profile"]);

    expect(unconfirmed.envelope).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
    expect(before.envelope).toMatchObject({ data: [{ profile: "live" }, { profile: "staging" }] });
    expect(deleted.envelope).toMatchObject({ ok: true, data: { profile: "live" } });
    expect(after.envelope).toMatchObject({ data: [{ profile: "staging" }] });
  });

  test("fails for a name that does not exist", async () => {
    const client = await clientWith({ live: ["--url", LIVE] });

    const result = await client.run(["self", "profile", "delete", "prod", "--yes"]);

    expect(result.envelope).toMatchObject({
      error: { code: "NOT_FOUND", message: "No Profile is called 'prod'. There are: live" },
    });
  });
});

describe("--profile", () => {
  test.each([["set"], ["bind"], ["delete"]])("is refused by self profile %s", async (name) => {
    const client = await clientWith({ live: ["--url", LIVE] });

    const result = await client.run(["self", "profile", name, "live", "--profile=live", "--yes"]);

    expect(result.envelope).toMatchObject({
      error: {
        code: "INVALID_INPUT",
        issues: [
          {
            kind: "not_applicable",
            message:
              "--profile does not apply to this command: it takes the name of a Profile as its argument",
          },
        ],
      },
    });
  });

  describe.each([
    { argv: ["self", "skills", "status"] },
    { argv: ["self", "skills", "install"] },
    { argv: ["self", "profile", "list"] },
    { argv: ["self", "profile", "unbind"] },
  ])("on $argv, which uses no Profile", ({ argv }) => {
    const packageRoot = join(import.meta.dirname, "..", "discovery", "tests", "packages", "full");
    const live = { live: ["--url", LIVE] };
    const both = { ...live, staging: ["--url", STAGING] };

    test.each([
      { exist: "one Profile exists", profiles: live, named: [], env: {} },
      { exist: "several exist", profiles: both, named: [], env: {} },
      { exist: "one is named", profiles: both, named: ["--profile", "live"], env: {} },
      {
        exist: "the variable names one that does not exist",
        profiles: both,
        named: [],
        env: { POD_YARD_PROFILE: "prod" },
      },
    ])("reports none when $exist", async ({ profiles, named, env }) => {
      const client = await clientWith(profiles, cliWith({ cmd: show }), { packageRoot });

      const result = await client.run([...argv, ...named], { env });

      expect(result).toMatchObject({ exitCode: 0, envelope: { meta: { profile: null } } });
    });

    test("fails for a name that does not exist, before anything changes", async () => {
      const client = await clientWith(live, cliWith({ cmd: show }), { packageRoot });

      const result = await client.run([...argv, "--profile", "prod"]);
      const schema = await client.run([...argv, "--schema"]);

      expect(result.envelope).toMatchObject({
        error: {
          code: "NOT_FOUND",
          message: "No Profile is called 'prod', which --profile names. There are: live",
          outcome: "not_started",
        },
        meta: { profile: null },
      });
      expect(schema.envelope).toMatchObject({
        data: {
          errors: expect.arrayContaining(["NOT_FOUND", "USER_ACTION_REQUIRED"]) as unknown,
        },
      });
    });
  });
});
