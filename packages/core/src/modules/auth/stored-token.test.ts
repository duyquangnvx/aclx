import { readFile, stat, writeFile } from "node:fs/promises";
import { platform } from "node:os";
import { dirname } from "node:path";

import { describe, expect, test } from "vitest";

import type { RunResult, TestClient } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { filesIn, tempDir } from "./tests/files.ts";
import {
  cliWith,
  clientOf,
  list,
  login,
  OTHER_TOKEN,
  setProfile,
  startService,
  TOKEN,
} from "./tests/service.ts";

const PERMISSIONS = 0o777;

async function modeOf(path: string): Promise<string> {
  return ((await stat(path)).mode & PERMISSIONS).toString(8);
}

async function fileWithToken(config: string): Promise<string> {
  for (const path of await filesIn(config)) {
    if ((await readFile(path, "utf8")).includes(TOKEN)) return path;
  }
  throw new Error("Expected a file with the token");
}

async function signedIn(): Promise<{ client: TestClient; config: string; url: string }> {
  const service = await startService();
  const config = await tempDir();
  const client = clientOf(cliWith(), { env: { POD_YARD_CONFIG_DIR: config } });
  const env = { POD_YARD_CONFIG_DIR: config };
  await client.run(["self", "profile", "set", "live", "--url", service.url], { env });
  await login(client, [], { env });
  return { client, config, url: service.url };
}

describe("the file of a Sign-in", () => {
  test.skipIf(platform() === "win32")("is readable by its owner only", async () => {
    const { config } = await signedIn();

    const path = await fileWithToken(config);

    expect(await modeOf(path)).toBe("600");
    expect(await modeOf(dirname(path))).toBe("700");
  });

  test("needs a person when it holds something else, and only logout and delete take it away", async () => {
    const { client, config, url } = await signedIn();
    const env = { POD_YARD_CONFIG_DIR: config };
    const path = await fileWithToken(config);
    const spoiled = `{"server":"${url}","token":"${TOKEN}","sceret":1}`;
    await writeFile(path, spoiled);
    const refused = {
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining(path) as unknown,
        recovery: { strategy: "manual" },
      },
    };

    const run = await client.run(["list"], { env });
    const again = await login(client, [], { token: OTHER_TOKEN, env });
    const shown = await client.run(["self", "profile", "show"], { env });
    const listed = await client.run(["self", "profile", "list"], { env });
    const untouched = await readFile(path, "utf8");
    const signedOut = await client.run(["self", "auth", "logout", "--yes"], { env });
    const after = await login(client, [], { env });

    expect(run.envelope).toMatchObject(refused);
    expect(again.envelope).toMatchObject(refused);
    expect(listed.envelope).toMatchObject(refused);
    expect(shown.envelope).toMatchObject({
      ok: true,
      data: { signIn: { problem: expect.stringContaining(path) as unknown } },
    });
    expect(untouched).toBe(spoiled);
    expect(signedOut.envelope).toMatchObject({ ok: true, data: { removed: true } });
    expect(after.envelope).toMatchObject({ ok: true });
    for (const { stdout, stderr } of [run, again, shown, listed, signedOut]) {
      expect(stdout + stderr).not.toContain(TOKEN);
    }
  });
});

const leaks: LoadedCommand = {
  ...list,
  run: async (args) => {
    await list.run(args);
    throw Object.assign(new Error("401 from the service"), { sent: TOKEN });
  },
};

describe("a token", () => {
  test("is in no output, whatever the command and also with --debug", async () => {
    const service = await startService();
    const cli = cliWith({
      commands: {
        list: async () => ({ input: list.input, default: list }),
        leaks: async () => ({ input: leaks.input, default: leaks }),
      },
    });
    const client = clientOf(cli);
    await setProfile(client, "live", service.url);
    const results: RunResult[] = [await login(client, ["--debug"])];
    const argvs = [
      ["list"],
      ["leaks"],
      ["self", "profile", "list"],
      ["self", "profile", "show"],
      ["self", "profile", "set", "live", "--team", "blue"],
      ["--context"],
      ["self", "auth", "logout"],
      ["self", "auth", "logout", "--yes"],
      ["self", "profile", "delete", "live", "--yes"],
    ];

    for (const argv of argvs) results.push(await client.run([...argv, "--debug"]));

    expect(results.find(({ stderr }) => stderr.includes("401 from the service"))).toBeDefined();
    expect(service.received.at(-1)?.authorization).toBe(`Bearer ${TOKEN}`);
    for (const { stdout, stderr } of results) expect(stdout + stderr).not.toContain(TOKEN);
  });
});
