import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";

import { afterAll, beforeAll, describe, expect, onTestFinished, test } from "vitest";

import { runNpm } from "./npm.ts";
import { buildFixture } from "./tests/build-fixture.ts";
import { ROOM_FOR_A_LOADED_MACHINE, startFixture } from "./tests/start-fixture.ts";

const ON_WINDOWS = process.platform === "win32";
const UPDATE_CHECK = ["self", "update-check"];

const RECORD_PROCESS = `
import { writeFileSync } from "node:fs";
import { join } from "node:path";
writeFileSync(join(process.env.ACLX_PROCESSES, String(process.pid)), "");
`;

let built = "";

beforeAll(() => {
  built = buildFixture();
  const manifest = { name: "fixture", version: "1.2.3", type: "module" };
  writeFileSync(join(built, "package.json"), JSON.stringify(manifest));
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

async function silentRegistry(): Promise<{ readonly url: string; readonly server: Server }> {
  const server = createServer(() => {});
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a port");
  return { url: `http://127.0.0.1:${String(address.port)}/`, server };
}

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function start(argv: readonly string[], registry: string) {
  const processes = mkdtempSync(join(built, "processes-"));
  const temporary = mkdtempSync(join(built, "temporary-"));
  const child: ChildProcess = startFixture(built, [...UPDATE_CHECK, ...argv], {
    ACLX_PROCESSES: processes,
    TMPDIR: temporary,
    NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(RECORD_PROCESS)}`,
    npm_config_registry: registry,
    npm_config_cache: join(processes, "..", "npm-cache"),
    npm_config_userconfig: join(processes, "..", "no-npmrc"),
  });
  const started = () => readdirSync(processes).map(Number);
  const leftBehind = () => readdirSync(temporary).filter((entry) => entry.startsWith("aclx-"));
  return { child, started, leftBehind, running: () => started().filter(isRunning) };
}

async function failureOf(child: ChildProcess): Promise<unknown> {
  if (child.stderr === null) throw new Error("Expected stderr to be piped");
  const [stderr] = await Promise.all([text(child.stderr), once(child, "exit")]);
  return JSON.parse(stderr) as unknown;
}

describe("npm that waits for a registry", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("ends with the Run when the Timeout is over", async () => {
    const { url } = await silentRegistry();
    const { child, started, running } = start(["--timeout", "8s"], url);

    const failure = await failureOf(child);

    expect(failure).toMatchObject({
      ok: false,
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_applied", details: { timeoutMs: 8000 } },
    });
    expect(child.exitCode).toBe(4);
    expect(started()).toHaveLength(2);
    await expect.poll(running).toEqual([]);
  });

  test.skipIf(ON_WINDOWS).each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const)("ends with the Run on %s", async (signal, exitCode) => {
    const { url, server } = await silentRegistry();
    const { child, started, running, leftBehind } = start([], url);
    await once(server, "request");
    const whileItAsks = leftBehind();

    child.kill(signal);

    expect(await failureOf(child)).toMatchObject({
      ok: false,
      error: { code: "CANCELLED", outcome: "not_applied", details: { signal } },
    });
    expect(child.exitCode).toBe(exitCode);
    expect(started()).toHaveLength(2);
    await expect.poll(running).toEqual([]);
    expect(whileItAsks).toHaveLength(1);
    expect(leftBehind()).toEqual([]);
  });
});

test("a Node without an npm beside it gives none, also when the PATH has one", async () => {
  const node = join(built, "bin", "node");

  expect(await runNpm(node, ["--version"], new AbortController().signal)).toEqual({
    kind: "absent",
    node,
  });
});
