import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import type { Cli } from "../../index.ts";
import { testCli } from "../../testing.ts";
import { packageWith, skillMd, writeFiles } from "./tests/package.ts";
import { dirsOf, MARKED, setup, statesOf } from "./tests/setup.ts";

describe("self skills status", () => {
  test("reports every skill as missing in both directories before an install", async () => {
    const { home, client } = await setup();

    const result = await client.run(["self", "skills", "status"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: [
        {
          skill: "fixture-use",
          dir: join(home, ".agents", "skills", "fixture-use"),
          state: "missing",
        },
        {
          skill: "fixture-use",
          dir: join(home, ".claude", "skills", "fixture-use"),
          state: "missing",
        },
      ],
    });
    expect(result.exitCode).toBe(0);
  });
});

const RENDERED = `---
name: fixture-use
description: Use the fixture CLI
allowed-tools: Bash(fixture --context)
---
# Fixture

!\`fixture --context 2>/dev/null || echo 'fixture is not on PATH: install it'\`

If no JSON appears above, run \`fixture --context\` before anything else.

Run \`fixture greet\`.
`;

describe("self skills install", () => {
  test("copies each skill into both directories with the context line rendered and a sidecar", async () => {
    const { home, client } = await setup({
      "skills/fixture-use/SKILL.md": MARKED,
      "skills/fixture-use/refs/notes.md": "notes\n",
    });

    const result = await client.run(["self", "skills", "install"]);

    expect(result.exitCode).toBe(0);
    for (const harness of [".agents", ".claude"]) {
      const dir = join(home, harness, "skills", "fixture-use");
      expect(await readFile(join(dir, "SKILL.md"), "utf8")).toBe(RENDERED);
      expect(await readFile(join(dir, "refs", "notes.md"), "utf8")).toBe("notes\n");
      expect(JSON.parse(await readFile(join(dir, ".aclx.json"), "utf8"))).toEqual({
        cli: "fixture",
        version: "1.0.0",
        files: {
          "SKILL.md": createHash("sha256").update(RENDERED).digest("hex"),
          "refs/notes.md": "444e0fffbd825e9610ff5b199485707a0c895339ae80c15cc8a8aee41b106fda",
        },
      });
    }
    expect((await client.run(["self", "skills", "status"])).envelope).toMatchObject({
      data: [{ state: "current" }, { state: "current" }],
    });
  });
});

describe("an installed skill whose source changed", () => {
  test("is outdated, and install replaces it with the new rendering", async () => {
    const { packageRoot, home, client } = await setup();
    await client.run(["self", "skills", "install"]);
    await writeFiles(packageRoot, {
      "skills/fixture-use/SKILL.md": skillMd("fixture-use", "New body.\n"),
    });

    expect(await statesOf(client)).toEqual(["outdated", "outdated"]);
    const result = await client.run(["self", "skills", "install"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        changes: [
          { state: "outdated", change: "update" },
          { state: "outdated", change: "update" },
        ],
      },
    });
    for (const dir of dirsOf(home)) {
      expect(await readFile(join(dir, "SKILL.md"), "utf8")).toContain("New body.");
      expect(await readdir(join(dir, ".."))).toEqual(["fixture-use"]);
    }
    expect(await statesOf(client)).toEqual(["current", "current"]);
  });
});

describe("an installed skill whose context line suggests npx", () => {
  test("is outdated, and install replaces the line", async () => {
    const { home, client } = await setup({
      "skills/fixture-use/SKILL.md": MARKED,
      "package.json": JSON.stringify({ name: "@acme/fixture-cli", version: "1.0.0" }),
    });
    const old = RENDERED.replace("install it", "install it, or run npx fixture --context");
    const sidecar = {
      cli: "fixture",
      version: "1.0.0",
      files: { "SKILL.md": createHash("sha256").update(old).digest("hex") },
    };
    for (const dir of dirsOf(home)) {
      await writeFiles(dir, { "SKILL.md": old, ".aclx.json": JSON.stringify(sidecar) });
    }

    expect(await statesOf(client)).toEqual(["outdated", "outdated"]);
    await client.run(["self", "skills", "install"]);

    for (const dir of dirsOf(home)) {
      const text = await readFile(join(dir, "SKILL.md"), "utf8");
      expect(text).toContain("install it with npm install -g @acme/fixture-cli'");
      expect(text).not.toContain("npx");
    }
    expect(await statesOf(client)).toEqual(["current", "current"]);
  });
});

async function edited() {
  const context = await setup();
  await context.client.run(["self", "skills", "install"]);
  const [agents = ""] = dirsOf(context.home);
  await writeFile(join(agents, "SKILL.md"), "mine\n");
  await writeFiles(context.packageRoot, {
    "skills/fixture-use/SKILL.md": skillMd("fixture-use", "New.\n"),
  });
  return { ...context, agents };
}

describe("an installed skill someone edited", () => {
  test("is modified, and install refuses it with CONFLICT before writing anything", async () => {
    const { home, client, agents } = await edited();

    expect(await statesOf(client)).toEqual(["modified", "outdated"]);
    const result = await client.run(["self", "skills", "install"]);

    expect(result.exitCode).toBe(1);
    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "CONFLICT",
        message: `Will not replace skills changed by someone else without --force: ${agents} (modified)`,
        outcome: "not_applied",
        recovery: { strategy: "reconcile" },
      },
    });
    expect(await readFile(join(agents, "SKILL.md"), "utf8")).toBe("mine\n");
    expect(await readFile(join(dirsOf(home)[1] ?? "", "SKILL.md"), "utf8")).not.toContain("New.");
  });

  test("install --force needs --yes, then replaces it", async () => {
    const { client, agents } = await edited();

    const unconfirmed = await client.run(["self", "skills", "install", "--force"]);
    expect(unconfirmed.envelope).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
    const result = await client.run(["self", "skills", "install", "--force", "--yes"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { changes: [{ state: "modified", change: "replace" }, { change: "update" }] },
    });
    expect(await readFile(join(agents, "SKILL.md"), "utf8")).toContain("New.");
  });

  test("uninstall refuses it without --force and removes it with --force --yes", async () => {
    const { home, client, agents } = await edited();

    const refused = await client.run(["self", "skills", "uninstall"]);
    expect(refused.envelope).toMatchObject({
      error: {
        code: "CONFLICT",
        message: `Will not remove skills changed by someone else without --force: ${agents} (modified)`,
      },
    });
    expect(await statesOf(client)).toEqual(["modified", "outdated"]);

    const removed = await client.run(["self", "skills", "uninstall", "--force", "--yes"]);
    expect(removed.envelope).toMatchObject({
      ok: true,
      data: { changes: [{ change: "remove" }, { change: "remove" }] },
    });
    expect(await readdir(join(home, ".agents", "skills"))).toEqual([]);
    expect(await statesOf(client)).toEqual(["missing", "missing"]);
  });
});

describe("a skill directory another tool owns", () => {
  test.each([
    ["no sidecar", {}],
    [
      "another CLI's sidecar",
      { ".aclx.json": JSON.stringify({ cli: "other", version: "1.0.0", files: {} }) },
    ],
    ["a sidecar that does not parse", { ".aclx.json": "{ not json" }],
  ])(
    "with %s is foreign: uninstall keeps it even with --force, install --force replaces it",
    async (_, extra) => {
      const { home, client } = await setup();
      const [agents = ""] = dirsOf(home);
      await writeFiles(agents, { "SKILL.md": "theirs\n", ...extra });

      expect(await statesOf(client)).toEqual(["foreign", "missing"]);
      expect((await client.run(["self", "skills", "install"])).envelope).toMatchObject({
        error: { code: "CONFLICT" },
      });
      const kept = await client.run(["self", "skills", "uninstall", "--force", "--yes"]);
      expect(kept.envelope).toMatchObject({
        ok: true,
        data: {
          changes: [
            { state: "foreign", change: "keep" },
            { state: "missing", change: "keep" },
          ],
        },
      });
      expect(await readFile(join(agents, "SKILL.md"), "utf8")).toBe("theirs\n");

      await client.run(["self", "skills", "install", "--force", "--yes"]);
      expect(await statesOf(client)).toEqual(["current", "current"]);
    },
  );
});

describe("--dry-run", () => {
  test("plans an install without writing anything", async () => {
    const { home, client } = await setup();

    const result = await client.run(["self", "skills", "install", "--dry-run"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      plan: {
        changes: [
          { skill: "fixture-use", dir: dirsOf(home)[0], state: "missing", change: "create" },
          { skill: "fixture-use", dir: dirsOf(home)[1], state: "missing", change: "create" },
        ],
        conflicts: [],
      },
    });
    expect(await readdir(home)).toEqual([]);
  });

  test("plans an install with the conflicts it would refuse, matching the plan schema", async () => {
    const { client, agents } = await edited();

    const result = await client.run(["self", "skills", "install", "--dry-run"]);

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      plan: {
        changes: [{ state: "outdated", change: "update" }],
        conflicts: [{ skill: "fixture-use", dir: agents, state: "modified" }],
      },
    });
    expect(await readFile(join(agents, "SKILL.md"), "utf8")).toBe("mine\n");
  });

  test("plans an uninstall without removing anything, matching the plan schema", async () => {
    const { home, client } = await setup();
    await client.run(["self", "skills", "install"]);

    const result = await client.run(["self", "skills", "uninstall", "--dry-run"]);

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toMatchObject({
      ok: true,
      plan: {
        changes: [
          { skill: "fixture-use", dir: dirsOf(home)[0], state: "current", change: "remove" },
          { skill: "fixture-use", dir: dirsOf(home)[1], state: "current", change: "remove" },
        ],
        conflicts: [],
      },
    });
    expect(await statesOf(client)).toEqual(["current", "current"]);
  });

  test("plans an uninstall with a modified skill as a conflict", async () => {
    const { client, agents } = await edited();

    const result = await client.run(["self", "skills", "uninstall", "--dry-run"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      plan: {
        changes: [{ state: "outdated", change: "remove" }],
        conflicts: [{ dir: agents, state: "modified" }],
      },
    });
  });
});

describe("--project", () => {
  test("installs at the git root above the working directory", async () => {
    const { home, cwd, client } = await setup();
    await mkdir(join(cwd, ".git"));
    const nested = join(cwd, "src");
    await mkdir(nested);

    await client.run(["self", "skills", "install", "--project"], { cwd: nested });

    expect(await statesOf(client)).toEqual(["missing", "missing"]);
    expect(await readdir(join(cwd, ".claude", "skills"))).toEqual(["fixture-use"]);
    expect(await readdir(home)).toEqual([]);
  });
});

describe("a CLI with no skills", () => {
  test("has an empty status and an install that changes nothing", async () => {
    const { home, client } = await setup({});

    expect((await client.run(["self", "skills", "status"])).envelope).toMatchObject({
      ok: true,
      data: [],
    });
    expect((await client.run(["self", "skills", "install"])).envelope).toMatchObject({
      ok: true,
      data: { changes: [] },
    });
    expect(await readdir(home)).toEqual([]);
  });
});

describe("an invalid Skill source", () => {
  test.each([
    ["a SKILL.md without frontmatter", { "skills/fixture-use/SKILL.md": "# Fixture\n" }],
    ["frontmatter that is not YAML", { "skills/fixture-use/SKILL.md": "---\nname: [\n---\n" }],
    ["frontmatter without a name", { "skills/fixture-use/SKILL.md": "---\ndescription: x\n---\n" }],
    [
      "frontmatter without a description",
      { "skills/fixture-use/SKILL.md": "---\nname: fixture-use\n---\n" },
    ],
    [
      "an empty description",
      { "skills/fixture-use/SKILL.md": '---\nname: fixture-use\ndescription: ""\n---\n' },
    ],
    [
      "a description of 1025 characters",
      {
        "skills/fixture-use/SKILL.md": `---\nname: fixture-use\ndescription: ${"a".repeat(1025)}\n---\n`,
      },
    ],
    ["an empty name", { "skills/fixture-use/SKILL.md": skillMd('""') }],
    ["a name in upper case", { "skills/Fixture/SKILL.md": skillMd("Fixture") }],
    ["a name with an underscore", { "skills/fixture_use/SKILL.md": skillMd("fixture_use") }],
    ["a name that starts with a hyphen", { "skills/-fixture/SKILL.md": skillMd("-fixture") }],
    ["a name that ends with a hyphen", { "skills/fixture-/SKILL.md": skillMd("fixture-") }],
    ["a name with two hyphens in a row", { "skills/fixture--x/SKILL.md": skillMd("fixture--x") }],
    ["a name of 65 characters", { [`skills/${"a".repeat(65)}/SKILL.md`]: skillMd("a".repeat(65)) }],
    ["a name other than its directory", { "skills/fixture-use/SKILL.md": skillMd("other") }],
    [
      "two context lines",
      { "skills/fixture-use/SKILL.md": skillMd("fixture-use", "{{context}}\n{{context}}\n") },
    ],
    ["a directory without SKILL.md", { "skills/fixture-use/README.md": "x\n" }],
  ])("with %s is INTERNAL and nothing is written", async (_, files) => {
    const { home, client } = await setup({
      "skills/a-good-one/SKILL.md": skillMd("a-good-one"),
      ...files,
    });

    const result = await client.run(["self", "skills", "install"]);

    expect(result).toMatchObject({
      exitCode: 5,
      envelope: { ok: false, error: { code: "INTERNAL" } },
    });
    expect(await readdir(home)).toEqual([]);
  });
});

test("install stops at the first of two invalid Skill sources", async () => {
  const { client } = await setup({
    "skills/a-first/SKILL.md": skillMd("other"),
    "skills/b-second/SKILL.md": skillMd("other"),
  });

  const { stderr } = await client.run(["self", "skills", "install", "--debug"]);

  expect(stderr).toContain("to be 'a-first', its directory");
  expect(stderr).not.toContain("b-second");
});

describe("the self group", () => {
  test("exists on every CLI and suggests its commands for a typo", async () => {
    const { client } = await setup();

    const result = await client.run(["self", "skills", "instal"]);

    expect(result).toMatchObject({
      exitCode: 2,
      envelope: {
        error: {
          code: "UNKNOWN_COMMAND",
          message: "Unknown command 'self skills instal'",
          details: { candidates: ["self skills install"] },
        },
      },
    });
  });

  test("never builds the app's Dependencies", async () => {
    const packageRoot = await packageWith({
      "skills/fixture-use/SKILL.md": skillMd("fixture-use"),
    });
    let built = false;
    const withDeps: Cli = {
      name: "fixture",
      commands: {},
      deps: {
        errors: ["UNAVAILABLE"],
        load: async () => ({
          default: () => {
            built = true;
            throw new Error("no network");
          },
        }),
      },
    };

    const result = await testCli(withDeps, { packageRoot }).run(["self", "skills", "status"]);

    expect(result.exitCode).toBe(0);
    expect(built).toBe(false);
  });

  test("takes --timeout as every command does", async () => {
    const { client } = await setup();

    const accepted = await client.run(["self", "skills", "status", "--timeout", "1h"]);
    const refused = await client.run(["self", "skills", "status", "--timeout", "30"]);

    expect(accepted.exitCode).toBe(0);
    expect(refused.envelope).toMatchObject({
      error: { code: "INVALID_INPUT", issues: [{ kind: "invalid" }] },
    });
  });

  test("lists its children when a group is named alone", async () => {
    const { client } = await setup();

    expect((await client.run(["self"])).envelope).toMatchObject({
      error: {
        code: "UNKNOWN_COMMAND",
        message: "Expected a command after 'self'",
        details: { candidates: ["self skills", "self update-check"] },
      },
    });
    expect((await client.run(["self", "skills"])).envelope).toMatchObject({
      error: {
        code: "UNKNOWN_COMMAND",
        details: {
          candidates: ["self skills install", "self skills status", "self skills uninstall"],
        },
      },
    });
  });
});
