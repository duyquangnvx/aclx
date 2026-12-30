import { type SpawnSyncReturns, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import process from "node:process";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { buildFixture, fixtureBinIn } from "./tests/build-fixture.ts";

const SUCCESS_LINE =
  /^\{"ok":true,"data":\{"message":"hello"\},"meta":\{"runId":"[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}","durationMs":\d+,"warnings":\[\]\}\}\n$/u;

const FIXTURE = join("modules", "host", "tests", "fixture");

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

function fixtureBin(): string {
  return fixtureBinIn(built);
}

function fixtureModule(urls: readonly string[], name: string): string[] {
  const module = pathToFileURL(join(realpathSync(built), FIXTURE, name));
  return urls.filter((url) => url === module.href);
}

function commandModules(urls: readonly string[]): string[] {
  const commands = pathToFileURL(join(realpathSync(built), FIXTURE, "commands"));
  return urls.filter((url) => url.startsWith(`${commands.href}/`));
}

function skillModules(urls: readonly string[]): string[] {
  const skills = pathToFileURL(join(realpathSync(built), "modules", "skills"));
  return urls.filter((url) => url.startsWith(`${skills.href}/`));
}

function authModules(urls: readonly string[]): string[] {
  const auth = pathToFileURL(join(realpathSync(built), "modules", "auth"));
  return urls.filter((url) => url.startsWith(`${auth.href}/`));
}

function isYaml(url: string): boolean {
  return url.includes("/node_modules/yaml/");
}

function httpModules(urls: readonly string[]): string[] {
  const modules = pathToFileURL(join(realpathSync(built), "modules"));
  return urls.filter((url) =>
    ["http-client", "exchange"].some((name) => url.startsWith(`${modules.href}/${name}/`)),
  );
}

function updateModules(urls: readonly string[]): readonly string[] {
  return urls.filter((url) => url.includes("/modules/update/"));
}

function npmModule(urls: readonly string[]): readonly string[] {
  return urls.filter((url) => url.endsWith("/modules/host/npm.js"));
}

const RECORD_MODULES = `
import { registerHooks } from "node:module";
import { writeFileSync } from "node:fs";
const urls = [];
registerHooks({ load: (url, context, nextLoad) => (urls.push(url), nextLoad(url, context)) });
process.on("exit", () => writeFileSync(process.env.ACLX_LOADED_MODULES, JSON.stringify(urls)));
`;

function runBuilt(argv: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [fixtureBin(), ...argv], { encoding: "utf8" });
}

function loadedModules(
  argv: string[],
  variables: Readonly<Record<string, string>> = {},
): { result: SpawnSyncReturns<string>; urls: string[] } {
  const record = join(built, "loaded-modules.json");
  const hook = `data:text/javascript,${encodeURIComponent(RECORD_MODULES)}`;
  const result = spawnSync(process.execPath, ["--import", hook, fixtureBin(), ...argv], {
    encoding: "utf8",
    env: { ...process.env, ...variables, ACLX_LOADED_MODULES: record },
  });
  const urls: unknown = JSON.parse(readFileSync(record, "utf8"));
  if (!Array.isArray(urls) || !urls.every((url) => typeof url === "string")) {
    throw new Error(`Expected a JSON array of module URLs in ${record}`);
  }
  return { result, urls };
}

describe("run(cli) on a real process", () => {
  test("writes the success Envelope to stdout, nothing to stderr, and exits 0", () => {
    const { stdout, stderr, status } = runBuilt(["greet"]);

    expect(stdout).toMatch(SUCCESS_LINE);
    expect(stderr).toBe("");
    expect(status).toBe(0);
  });

  test("writes an INTERNAL failure to stderr only and exits 5", () => {
    const { stdout, stderr, status } = runBuilt(["throws"]);

    expect(stdout).toBe("");
    expect(stderr).toMatch(
      /^\{"ok":false,"error":\{"code":"INTERNAL","message":"Unexpected error in throws",.*\}\n$/u,
    );
    expect(stderr).not.toContain("hunter2");
    expect(status).toBe(5);
  });

  test("leaves the console alone, so a handler's console.log reaches stdout before the Envelope", () => {
    const { stdout, status } = runBuilt(["noisy"]);

    const [noise, ...rest] = stdout.split(/(?<=\n)/v);
    expect(noise).toBe("noise\n");
    expect(rest.join("")).toMatch(SUCCESS_LINE);
    expect(status).toBe(0);
  });
});

describe("--timeout on a real process", () => {
  const WELL_BEFORE_THE_DEADLINE_MS = 60_000;

  test("does not hold back the end of a Run that finishes early", () => {
    const { stdout, status, signal } = spawnSync(
      process.execPath,
      [fixtureBin(), "greet", "--timeout", "1h"],
      { encoding: "utf8", timeout: WELL_BEFORE_THE_DEADLINE_MS },
    );

    expect(stdout).toMatch(SUCCESS_LINE);
    expect({ status, signal }).toEqual({ status: 0, signal: null });
  });

  test("ends a handler that only waits for signal", () => {
    const { stdout, stderr, status } = runBuilt(["waits", "--timeout", "200ms"]);

    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toMatchObject({
      ok: false,
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_applied", details: { timeoutMs: 200 } },
    });
    expect(status).toBe(4);
  });

  test("writes nothing but the Envelope when the Deadline passed while the command loaded", () => {
    const { stdout, stderr, status } = runBuilt(["waits", "--timeout", "1ms"]);

    expect(stdout).toBe("");
    expect(stderr).toMatch(/^\{"ok":false,"error":\{"code":"DEADLINE_EXCEEDED",.*\}\n$/u);
    expect(status).toBe(4);
  });
});

const LONG_AFTER_THE_GRACE_PERIOD_MS = 60_000;
const ROOM_FOR_A_LOADED_MACHINE = { timeout: 2 * LONG_AFTER_THE_GRACE_PERIOD_MS };

const SMALL_HEAP_MB = 64;
const SLOW_READER_MS = 10;

async function readSlowly(command: string) {
  const argv = [fixtureBin(), command, "--output", "-", "--timeout", "2s"];
  const child = spawn(process.execPath, argv, {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NODE_OPTIONS: `--max-old-space-size=${SMALL_HEAP_MB}` },
    timeout: LONG_AFTER_THE_GRACE_PERIOD_MS,
  });
  let sent = 0;
  child.stdout.on("data", (chunk: Uint8Array) => {
    sent += chunk.length;
    child.stdout.pause();
    setTimeout(() => child.stdout.resume(), SLOW_READER_MS);
  });
  const [stderr, exit] = await Promise.all([
    text(child.stderr),
    new Promise((resolve) => {
      child.on("exit", (exitCode, signal) => {
        resolve({ exitCode, signal });
      });
    }),
  ]);
  return { stderr, exit, sent };
}

describe("the end of the process", ROOM_FOR_A_LOADED_MACHINE, () => {
  const OUTPUT_LENGTH = 512 * 1024;
  const HELD_LENGTH = 64 * 1024 * 1024;

  test("comes after the whole Envelope when a handler never ends", () => {
    const { stdout, stderr, status, signal } = spawnSync(
      process.execPath,
      [fixtureBin(), "ignores", "--timeout", "2s"],
      { encoding: "utf8", timeout: LONG_AFTER_THE_GRACE_PERIOD_MS, maxBuffer: 4 * OUTPUT_LENGTH },
    );

    expect({ status, signal }).toEqual({ status: 4, signal: null });
    expect(stdout).toHaveLength(OUTPUT_LENGTH);
    expect(stderr.endsWith("\n")).toBe(true);
    expect(JSON.parse(stderr)).toMatchObject({
      ok: false,
      error: { code: "DEADLINE_EXCEEDED", outcome: "unknown" },
      meta: { warnings: [{ code: "APP_WARNING", message: "w".repeat(OUTPUT_LENGTH) }] },
    });
  });

  test("comes with the exit code of the failure when nobody reads the Envelope any more", async () => {
    const child = spawn(process.execPath, [fixtureBin(), "ignores", "--timeout", "2s"], {
      stdio: ["ignore", "ignore", "pipe"],
      timeout: LONG_AFTER_THE_GRACE_PERIOD_MS,
    });
    child.stderr.destroy();

    const exit = await new Promise((resolve) => {
      child.on("exit", (exitCode, signal) => {
        resolve({ exitCode, signal });
      });
    });

    expect(exit).toEqual({ exitCode: 4, signal: null });
  });

  test.each([
    { to: "stdout", output: () => "-", sent: "one\n" },
    { to: "a file", output: () => join(built, "streamed.txt"), sent: "" },
  ])("comes after the Envelope when a stream to $to never ends", ({ output, sent }) => {
    const { stdout, stderr, status, signal } = spawnSync(
      process.execPath,
      [fixtureBin(), "streams", "--output", output(), "--timeout", "2s"],
      { encoding: "utf8", timeout: LONG_AFTER_THE_GRACE_PERIOD_MS },
    );

    expect({ status, signal, stdout }).toEqual({ status: 4, signal: null, stdout: sent });
    expect(JSON.parse(stderr)).toMatchObject({
      ok: false,
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_applied" },
    });
    expect(existsSync(join(built, "streamed.txt"))).toBe(false);
  });

  test("comes with the failure when a stream yields faster than stdout is read", async () => {
    const { exit, stderr, sent } = await readSlowly("floods");

    expect(exit).toEqual({ exitCode: 4, signal: null });
    expect(JSON.parse(stderr)).toMatchObject({ ok: false, error: { code: "DEADLINE_EXCEEDED" } });
    expect(sent).toBeGreaterThan(0);
  });

  test("comes with the failure when bytes are not read within the Grace period", async () => {
    const { exit, stderr, sent } = await readSlowly("holds");

    expect(exit).toEqual({ exitCode: 4, signal: null });
    expect(JSON.parse(stderr)).toMatchObject({
      ok: false,
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_applied" },
    });
    expect(sent).toBeLessThan(HELD_LENGTH);
  });

  test("is left to Node when the framework stopped waiting for nothing", () => {
    const { stdout, status } = runBuilt(["lingers", "--timeout", "1h"]);

    const [envelope, ...rest] = stdout.split(/(?<=\n)/v);
    expect(JSON.parse(envelope ?? "")).toMatchObject({ ok: true, data: null });
    expect(rest).toEqual(["later\n"]);
    expect(status).toBe(0);
  });
});

describe("--context on a real process", () => {
  test("reports paths against the entry file's package root and loads no command module", () => {
    const root = realpathSync(built);

    const { result, urls } = loadedModules(["greet", "--context"]);

    const envelope: unknown = JSON.parse(result.stdout);
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        name: "fixture",
        version: "1.2.3",
        docs: join(root, "docs"),
        changelog: join(root, "CHANGELOG.md"),
        app: null,
      },
      meta: { warnings: [] },
    });
    expect(envelope).not.toHaveProperty("meta.runId");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(urls).toContainEqual(expect.stringMatching(/\/fixture\/cli\.js$/u));
    expect(commandModules(urls)).toEqual([]);
    expect(fixtureModule(urls, "deps.js")).toEqual([]);
  });

  test("loads no module of the skills Module and no yaml", () => {
    const { result, urls } = loadedModules(["--context"]);

    expect(result.status).toBe(0);
    expect(skillModules(urls)).toEqual([]);
    expect(urls.filter(isYaml)).toEqual([]);
  });

  test.each([
    ["greet"],
    ["--context"],
    ["--version"],
    ["--help"],
    ["self", "update-check", "--context"],
  ])("loads neither the update Module nor what runs npm for %j", (...argv) => {
    const { result, urls } = loadedModules(argv);

    expect(result.status).toBe(0);
    expect(updateModules(urls)).toEqual([]);
    expect(npmModule(urls)).toEqual([]);
  });

  test("the module record sees the update Module when self update-check runs, and what runs npm only when it asks", () => {
    const { result, urls } = loadedModules(["self", "update-check"]);

    expect(JSON.parse(result.stderr)).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(updateModules(urls)).not.toEqual([]);
    expect(npmModule(urls)).toEqual([]);
  });

  test("the module record sees the skills Module and yaml when self skills runs", () => {
    const { result, urls } = loadedModules(["self", "skills", "status"]);

    expect(result.status).toBe(0);
    expect(skillModules(urls)).not.toEqual([]);
    expect(urls.filter(isYaml)).not.toEqual([]);
  });

  test("the module record sees a command module and the Dependencies module when a command runs", () => {
    const { urls } = loadedModules(["greet"]);

    expect(commandModules(urls)).toHaveLength(1);
    expect(fixtureModule(urls, "deps.js")).toHaveLength(1);
  });

  test.each([[["greet"]], [["--help"]], [["--context"]]])(
    "loads no auth Module for %j when the CLI declares no auth",
    (argv) => {
      const { result, urls } = loadedModules(argv);

      expect(result.status).toBe(0);
      expect(authModules(urls)).toEqual([]);
    },
  );

  test.each([
    [["--help"]],
    [["greet", "--help"]],
    [["greet", "--schema"]],
    [["--context"]],
    [["--version"]],
  ])("loads no auth Module for the Discovery flag in %j when the CLI declares auth", (argv) => {
    const { result, urls } = loadedModules(argv, { FIXTURE_AUTH: "is declared" });

    expect(result.status).toBe(0);
    expect(authModules(urls)).toEqual([]);
  });

  test.each([[["--help"]], [["--context"]], [["--version"]], [["greet", "--schema"]]])(
    "answers %j with a proxy address that cannot be used, and loads no more for a proxy",
    (argv) => {
      const without = loadedModules(argv, { HTTPS_PROXY: "" });
      const { result, urls } = loadedModules(argv, { HTTPS_PROXY: "not a url" });

      expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: "" });
      expect(urls).toEqual(without.urls);
      expect(urls.filter((url) => url.endsWith("/host/proxy.js"))).toEqual([]);
    },
  );

  test("the module record sees the auth Module when a command of a CLI with auth runs", () => {
    const { result, urls } = loadedModules(["greet"], {
      FIXTURE_AUTH: "is declared",
      FIXTURE_TOKEN: "token-ana",
    });

    expect(result.status).toBe(0);
    expect(authModules(urls)).not.toEqual([]);
  });

  test.each([
    [["greet"]],
    [["greet", "--help"]],
    [["greet", "--schema"]],
    [["--context"]],
    [["--version"]],
  ])("loads no HTTP client for %j, though another command has one", (argv) => {
    const { result, urls } = loadedModules(argv);

    expect(result.status).toBe(0);
    expect(httpModules(urls)).toEqual([]);
  });

  test("the module record sees the HTTP client when a command that imports it runs", () => {
    const { result, urls } = loadedModules(["reads", "http://127.0.0.1:1"]);

    expect(JSON.parse(result.stderr)).toMatchObject({ error: { code: "UNAVAILABLE" } });
    expect(httpModules(urls)).not.toEqual([]);
  });

  test("prints the version as text", () => {
    const { stdout, stderr, status } = runBuilt(["--version"]);

    expect({ stdout, stderr, status }).toEqual({ stdout: "1.2.3\n", stderr: "", status: 0 });
  });
});

type Exit = {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
};

async function runWithOpenStdin(argv: string[], written: string): Promise<Exit> {
  const child = spawn(process.execPath, [fixtureBin(), ...argv], {
    stdio: "pipe",
    timeout: LONG_AFTER_THE_GRACE_PERIOD_MS,
    killSignal: "SIGKILL",
  });
  child.stdin.write(written);
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  return new Promise((resolve) => {
    child.on("close", (exitCode) => {
      resolve({ stdout, stderr, exitCode });
    });
  });
}

describe("stdin on a real process", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("is never awaited when no argument claims it, even left open", async () => {
    const { stdout, exitCode } = await runWithOpenStdin(["echo", "Plan"], "{}");

    expect(JSON.parse(stdout)).toMatchObject({ ok: true, data: { title: "Plan" } });
    expect(exitCode).toBe(0);
  });

  test("that stays open holds back neither the Envelope nor the end of the process", async () => {
    const { stdout, stderr, exitCode } = await runWithOpenStdin(
      ["echo", "--input", "-", "--timeout", "2s"],
      '{"title":',
    );

    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toMatchObject({
      ok: false,
      error: { code: "DEADLINE_EXCEEDED", outcome: "not_started" },
    });
    expect(exitCode).toBe(4);
  });

  test("that stays open does not hold back the end of a process whose handler stopped reading it", async () => {
    const { stderr, exitCode } = await runWithOpenStdin(["counts", "-", "--timeout", "2s"], "abc");

    expect(JSON.parse(stderr)).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
    expect(exitCode).toBe(4);
  });

  test("is read for --input -", () => {
    const { stdout, status } = spawnSync(process.execPath, [fixtureBin(), "echo", "--input", "-"], {
      encoding: "utf8",
      input: '{"title":"Plan"}',
    });

    expect(JSON.parse(stdout)).toMatchObject({ ok: true, data: { title: "Plan" } });
    expect(status).toBe(0);
  });
});
