import { join } from "node:path";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { fail, pending } from "../../index.ts";
import { testCli, type TestClient } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { clientWith, cliWith, LIVE, show, write } from "./tests/profiles.ts";

async function helpOf(client: TestClient): Promise<string> {
  const root = await client.run(["--help"]);
  const self = await client.run(["self", "--help"]);
  return `${root.stdout}${self.stdout}`;
}

describe("meta.profile", () => {
  const failing: LoadedCommand = {
    ...write,
    execution: { effect: "read" },
    errors: ["CONFLICT"],
    run: () => fail("CONFLICT"),
  };
  const throwing: LoadedCommand = {
    ...show,
    run: () => {
      throw new Error("no");
    },
  };
  const commands = { cmd: show, write, failing, throwing };

  test.each([
    { kind: "a success", argv: ["cmd"], envelope: { ok: true } },
    { kind: "a dry run", argv: ["write", "--dry-run"], envelope: { ok: true, plan: null } },
    { kind: "a failure", argv: ["failing"], envelope: { error: { code: "CONFLICT" } } },
    { kind: "a throw", argv: ["throwing"], envelope: { error: { code: "INTERNAL" } } },
    {
      kind: "a Confirmation that is missing, which also says it",
      argv: ["write"],
      envelope: {
        error: {
          code: "CONFIRMATION_REQUIRED",
          message:
            "write needs --yes; pass --dry-run to preview what it would do. It would use the Profile 'live'",
        },
      },
    },
  ])("names the Profile on $kind", async ({ argv, envelope }) => {
    const client = await clientWith({ live: ["--url", LIVE] }, cliWith(commands));

    const result = await client.run(argv);

    expect(result.envelope).toMatchObject({ ...envelope, meta: { profile: "live" } });
  });

  test.each([
    { problem: "an unknown command", argv: ["other"], code: "UNKNOWN_COMMAND" },
    { problem: "wrong input", argv: ["cmd", "--other"], code: "INVALID_INPUT" },
  ])("is null when $problem ended the Run before one was chosen", async ({ argv, code }) => {
    const client = await clientWith({ live: ["--url", LIVE] }, cliWith(commands));

    const result = await client.run(argv);

    expect(result.envelope).toMatchObject({ error: { code }, meta: { profile: null } });
  });
});

describe("a suggested command", () => {
  const input = { id: z.string() };
  const get: LoadedCommand = { ...show, input, cli: { positional: ["id"] } };
  const failing: LoadedCommand = {
    ...show,
    errors: ["CONFLICT"],
    run: () => fail("CONFLICT", { command: suggestion("get", { id: "7" }) }),
  };
  const started: LoadedCommand = {
    ...show,
    run: () => pending({}, suggestion("get", { id: "7" })),
  };
  const cli = cliWith({ get, failing, started });

  test.each([
    { chosen: "by --profile", argv: ["--profile=live"], env: {} },
    { chosen: "by the variable", argv: [], env: { POD_YARD_PROFILE: "live" } },
    { chosen: "for being the only one", argv: [], env: {} },
  ])("carries the Profile chosen $chosen", async ({ argv, env }) => {
    const client = await clientWith({ live: ["--url", LIVE] }, cli);

    const failed = await client.run(["failing", ...argv], { env });
    const pended = await client.run(["started", ...argv], { env });

    const command = {
      command: "pod-yard get --profile live 7",
      argv: ["pod-yard", "get", "--profile", "live", "7"],
    };
    expect(failed.envelope).toMatchObject({ error: { recovery: command } });
    expect(pended.envelope).toMatchObject({ ok: true, next: command });
  });

  test("has no --profile when the Run used none", async () => {
    const client = await clientWith({}, cli);

    const result = await client.run(["failing"], { env: { POD_YARD_URL: LIVE } });

    expect(result.envelope).toMatchObject({
      error: { recovery: { command: "pod-yard get 7" } },
    });
  });
});

describe("a CLI without Settings", () => {
  const { settings: _settings, ...bare } = cliWith({ cmd: { ...show, run: () => ({}) } });
  const packageRoot = join(import.meta.dirname, "..", "discovery", "tests", "packages", "full");

  test("has no Profile in meta, and ignores the variable", async () => {
    const result = await testCli(bare).run(["cmd"], { env: { POD_YARD_PROFILE: "live" } });

    expect(result.envelope).toMatchObject({ ok: true });
    expect(result.envelope?.meta).not.toHaveProperty("profile");
  });

  test("refuses --profile with its own reason", async () => {
    const result = await testCli(bare).run(["cmd", "--profile", "live"]);

    expect(result.envelope).toMatchObject({
      error: {
        code: "INVALID_INPUT",
        issues: [
          {
            path: [],
            kind: "not_applicable",
            message:
              "--profile does not apply to this command: this CLI has no Settings, so it has no Profiles",
          },
        ],
      },
    });
  });

  test("lists neither the flag nor the commands, which one with Settings does", async () => {
    const without = testCli(bare, { packageRoot });
    const having = testCli(cliWith({ cmd: show }), { packageRoot });

    const unknown = await without.run(["self", "profile", "list"]);

    expect(unknown.envelope).toMatchObject({ error: { code: "UNKNOWN_COMMAND" } });
    expect(await helpOf(without)).not.toMatch(/profile/iu);
    expect(await helpOf(having)).toMatch(/^ {2}--profile <name> +Use the settings/mu);
    expect(await helpOf(having)).toMatch(/^ {2}profile +Keep the settings/mu);
  });
});
