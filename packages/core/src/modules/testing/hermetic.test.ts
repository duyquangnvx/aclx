import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { z } from "zod";
import { describe, expect, onTestFinished, test } from "vitest";

import { content, defineCli, defineCommand, fail, t } from "../../index.ts";

import { assertFail, assertOk, type RunOptions, type TestClient, testCli } from "../../testing.ts";
import { cli } from "./tests/typed/cli.ts";

const UNREADABLE = /Expected a readable file at (?<path>.+) \(ENOENT\)$/v;

async function workingDirectoryOf(client: TestClient, options?: RunOptions): Promise<string> {
  const result = await client.run(["echo", "x", "--body-file", "absent.txt"], options);
  assertFail(result, "INVALID_INPUT");
  const path = UNREADABLE.exec(result.envelope.error.issues[0]?.message ?? "")?.groups?.["path"];
  if (path === undefined) throw new Error("Expected an unreadable-file issue naming its path");
  return dirname(path);
}

describe("a client's working directory", () => {
  test("is a fresh path in the temporary directory, created by the first write and removed on dispose", async () => {
    const client = testCli(cli);
    const directory = await workingDirectoryOf(client);

    expect(dirname(directory)).toBe(dirname(join(tmpdir(), "x")));
    expect(existsSync(directory)).toBe(false);
    mkdirSync(join(directory, "nested"), { recursive: true });

    await client[Symbol.asyncDispose]();

    expect(existsSync(directory)).toBe(false);
  });

  test("is the same directory for every Run of one client and differs between clients", async () => {
    const client = testCli(cli);
    const first = await workingDirectoryOf(client);
    mkdirSync(first);
    writeFileSync(join(first, "body.txt"), "kept");

    const result = await client.run(["echo", "x", "--body-file", "body.txt"]);

    assertOk(result);
    expect(result.envelope.data).toMatchObject({ body: "kept" });
    expect(await workingDirectoryOf(testCli(cli))).not.toBe(first);
    await client[Symbol.asyncDispose]();
  });

  test("can be replaced per client and per Run", async () => {
    const elsewhere = join(tmpdir(), "elsewhere");

    expect(await workingDirectoryOf(testCli(cli, { cwd: elsewhere }))).toBe(elsewhere);
    expect(await workingDirectoryOf(testCli(cli, { cwd: elsewhere }), { cwd: tmpdir() })).toBe(
      tmpdir(),
    );
  });
});

describe("the temporary Workspace", () => {
  const report = defineCommand({
    description: "Write a report",
    output: z.object({ report: t.file({ mimeType: "text/plain" }) }),
    execution: { effect: "read" },
    run: () => ({ report: content.bytes(new TextEncoder().encode("done")) }),
  });
  const writer = defineCli({
    name: "writer",
    commands: { report: async () => ({ input: report.input, default: report }) },
  });

  test("holds the Artifacts of every Run until the client is disposed", async () => {
    const client = testCli(writer);
    const first = await client.run(["report"]);
    const second = await client.run(["report"]);
    const paths = [...first.artifacts, ...second.artifacts].map((each) => each.path);

    expect(paths).toHaveLength(2);
    expect(paths.every((path) => path.startsWith(join(tmpdir(), "aclx-test-")))).toBe(true);
    expect(paths.every((path) => existsSync(path))).toBe(true);

    await client[Symbol.asyncDispose]();

    expect(paths.some((path) => existsSync(path))).toBe(false);
  });
});

describe("the clock", () => {
  test("is fixed, and runIds are drawn from it", async () => {
    const result = await testCli(cli).run("status");

    expect(result.envelope.meta).toEqual({
      runId: "019b76da-a800-7000-8000-000000000000",
      durationMs: 0,
      warnings: [],
    });
  });

  test("can be set per client and per Run", async () => {
    const client = testCli(cli, { now: Date.UTC(2030, 0, 1) });

    const first = await client.run("status");
    const second = await client.run("status", {}, { now: Date.UTC(2031, 0, 1) });

    expect(first.envelope.meta.runId).toBe("01b8dac5-b400-7000-8000-000000000000");
    expect(second.envelope.meta.runId).toBe("01c03276-e000-7000-8000-000000000001");
  });
});

describe("a proxy in the environment of a test", () => {
  const ask = defineCommand({
    description: "Ask a host that no server has",
    output: z.object({ reply: z.string() }),
    execution: { effect: "read" },
    errors: ["UNAVAILABLE"],
    run: async () => {
      const response = await fetch("http://service.invalid/").catch(() => null);
      if (response === null) return fail("UNAVAILABLE", { cause: "network" });
      return { reply: await response.text() };
    },
  });
  const asker = defineCli({
    name: "asker",
    commands: { ask: async () => ({ input: ask.input, default: ask }) },
  });

  test("is not applied to the process of the test", async () => {
    const proxy = createServer((_request, response) => response.end("through the proxy"));
    let asked = 0;
    proxy.on("connection", () => {
      asked += 1;
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    onTestFinished(() => void proxy.close());
    const { port } = z.object({ port: z.number() }).parse(proxy.address());
    await using client = testCli(asker);

    const result = await client.run(["ask"], { env: { HTTP_PROXY: `http://127.0.0.1:${port}` } });
    const unusable = await client.run(["ask"], { env: { HTTP_PROXY: "not a url" } });

    assertFail(result, "UNAVAILABLE");
    assertFail(unusable, "UNAVAILABLE");
    expect(asked).toBe(0);
  });
});
