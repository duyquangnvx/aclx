import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { platform } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, test } from "vitest";

import { testCli } from "../../testing.ts";
import { cliWith, filesIn, LIVE, show, STAGING, tempDir } from "./tests/profiles.ts";

const PERMISSIONS = 0o777;

async function modeOf(path: string): Promise<string> {
  return ((await stat(path)).mode & PERMISSIONS).toString(8);
}

describe("the files of the Profiles", () => {
  const spoiled = [
    { problem: "is not JSON", spoil: async (path: string) => writeFile(path, "{") },
    {
      problem: "holds something else",
      spoil: async (path: string) => writeFile(path, '{"url":"secret"}'),
    },
    {
      problem: "cannot be read",
      spoil: async (path: string) => {
        await rm(path);
        await mkdir(path);
      },
    },
  ];

  test.each(spoiled)("need a person when one $problem, and stay as they are", async ({ spoil }) => {
    const config = await tempDir();
    const env = { POD_YARD_CONFIG_DIR: config };
    const client = testCli(cliWith({ cmd: show }));
    await client.run(["self", "profile", "set", "live", "--url", LIVE], { env });
    const [path = ""] = await filesIn(config);
    await spoil(path);
    const before = await stat(path);
    const refused = {
      exitCode: 1,
      envelope: {
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining(path) as unknown,
          recovery: { strategy: "manual" },
        },
      },
    };

    const run = await client.run(["cmd"], { env });
    const shown = await client.run(["self", "profile", "show"], { env });
    const list = await client.run(["self", "profile", "list"], { env });
    const set = await client.run(["self", "profile", "set", "live", "--url", STAGING], { env });

    expect(run).toMatchObject(refused);
    expect(run.envelope).toMatchObject({
      error: { outcome: "not_started" },
      meta: { profile: "live" },
    });
    expect(run.stderr).not.toContain("secret");
    expect(shown).toMatchObject(refused);
    expect(list).toMatchObject(refused);
    expect(set).toMatchObject(refused);
    expect(await stat(path)).toMatchObject({ mtimeMs: before.mtimeMs, size: before.size });
  });

  test("do not keep a Run from another Profile when one is spoiled, and that one can be deleted", async () => {
    const config = await tempDir();
    const env = { POD_YARD_CONFIG_DIR: config };
    const client = testCli(cliWith({ cmd: show }));
    await client.run(["self", "profile", "set", "live", "--url", LIVE], { env });
    const [path = ""] = await filesIn(config);
    await writeFile(path, "{");
    await client.run(["self", "profile", "set", "staging", "--url", STAGING], { env });

    const other = await client.run(["cmd", "--profile", "staging"], { env });
    const deleted = await client.run(["self", "profile", "delete", "live", "--yes"], { env });
    const only = await client.run(["cmd"], { env });

    expect(other.envelope).toMatchObject({ ok: true, data: { url: STAGING } });
    expect(deleted.envelope).toMatchObject({ ok: true });
    expect(only.envelope).toMatchObject({ ok: true, meta: { profile: "staging" } });
  });

  test("need a person when their directory cannot be read or written", async () => {
    const config = await tempDir();
    const env = { POD_YARD_CONFIG_DIR: config, POD_YARD_URL: LIVE };
    const client = testCli(cliWith({ cmd: show }));
    await client.run(["self", "profile", "set", "live"], { env });
    const [path = ""] = await filesIn(config);
    const directory = dirname(path);
    await rm(directory, { recursive: true });
    await writeFile(directory, "a file, not a directory");

    const run = await client.run(["cmd"], { env });
    const set = await client.run(["self", "profile", "set", "live"], { env });

    for (const { envelope } of [run, set]) {
      expect(envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining(directory) as unknown,
        },
      });
    }
  });

  test("need a person in a project whose own is spoiled, until unbind takes it away", async () => {
    const config = await tempDir();
    const cwd = await tempDir();
    const at = { cwd, env: { POD_YARD_CONFIG_DIR: config } };
    const client = testCli(cliWith({ cmd: show }));
    await client.run(["self", "profile", "set", "live", "--url", LIVE], at);
    const [profile = ""] = await filesIn(config);
    await client.run(["self", "profile", "bind", "live"], at);
    const [path = ""] = (await filesIn(config)).filter((file) => file !== profile);
    await writeFile(path, "{");
    const refused = {
      error: {
        code: "USER_ACTION_REQUIRED",
        message: `${path} does not hold a Project Profile. Ask the user to correct or remove it`,
      },
    };

    const run = await client.run(["cmd"], at);
    const named = await client.run(["cmd", "--profile", "live"], at);
    const bound = await client.run(["self", "profile", "bind", "live"], at);
    const unbound = await client.run(["self", "profile", "unbind"], at);
    const after = await client.run(["cmd"], at);

    expect(run.envelope).toMatchObject(refused);
    expect(named.envelope).toMatchObject({ ok: true });
    expect(bound.envelope).toMatchObject(refused);
    expect(unbound.envelope).toMatchObject({ ok: true, data: { removed: true } });
    expect(after.envelope).toMatchObject({ ok: true, data: { url: LIVE } });
  });

  test("do not keep a Profile from being deleted when that of a project is spoiled", async () => {
    const config = await tempDir();
    const env = { POD_YARD_CONFIG_DIR: config };
    const client = testCli(cliWith({ cmd: show }));
    await client.run(["self", "profile", "set", "live", "--url", LIVE], { env });
    const [profile = ""] = await filesIn(config);
    await client.run(["self", "profile", "bind", "live"], { env, cwd: await tempDir() });
    const [path = ""] = (await filesIn(config)).filter((file) => file !== profile);
    await writeFile(path, "{");
    await client.run(["self", "profile", "bind", "live"], { env, cwd: await tempDir() });

    const deleted = await client.run(["self", "profile", "delete", "live", "--yes"], { env });
    const listed = await client.run(["self", "profile", "list"], { env });

    expect(deleted.envelope).toMatchObject({
      ok: true,
      data: { profile: "live", projectProfilesLeft: 1 },
      meta: {
        warnings: [
          {
            code: "PROJECT_PROFILE_UNREADABLE",
            message: `More projects than counted may use the Profile. ${path} does not hold a Project Profile. Ask the user to correct or remove it`,
          },
        ],
      },
    });
    expect(listed.envelope).toMatchObject({ data: [] });
  });

  test.skipIf(platform() === "win32")("have mode 0600 in a directory with mode 0700", async () => {
    const config = join(await tempDir(), "config");
    const env = { POD_YARD_CONFIG_DIR: config };
    const client = testCli(cliWith({ cmd: show }));

    await client.run(["self", "profile", "set", "live", "--url", LIVE], { env });
    await client.run(["self", "profile", "set", "live", "--url", STAGING], { env });
    await client.run(["self", "profile", "bind", "live"], { env });
    const files = await filesIn(config);

    expect(files).toHaveLength(2);
    for (const file of files) {
      expect(await modeOf(file)).toBe("600");
      expect(await modeOf(dirname(file))).toBe("700");
    }
    expect(await modeOf(config)).toBe("700");
  });
});
