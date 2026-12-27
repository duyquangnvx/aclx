import process from "node:process";

import { z } from "zod";
import { describe, expect, onTestFinished, test, vi } from "vitest";

import { defineCli, defineCommand } from "../../index.ts";
import { testCli } from "../../testing.ts";

const writers = {
  "console-log": () => {
    // oxlint-disable-next-line no-console -- The handler writes Stray output on purpose.
    console.log("from", "console.log");
  },
  "stdout-write": () => {
    process.stdout.write("from stdout.write\n");
  },
  "late-write": async () => {
    await Promise.resolve();
    process.stdout.write(new TextEncoder().encode("bytes"));
  },
} as const;

const command = (write: () => unknown, effect: "read" | "write") =>
  defineCommand({
    description: "Write to the real stdout",
    output: z.object({}),
    execution: effect === "read" ? { effect: "read" } : { effect: "write", idempotency: "none" },
    run: async () => {
      await write();
      return {};
    },
  });

const module = <C extends { readonly input?: unknown }>(
  built: C,
): { readonly input: C["input"]; readonly default: C } => ({
  input: built.input,
  default: built,
});

const handlerStarted = Promise.withResolvers<void>();
const outsideHasWritten = Promise.withResolvers<void>();

const cli = defineCli({
  name: "fixture",
  commands: {
    "console-log": async () => module(command(writers["console-log"], "read")),
    "stdout-write": async () => module(command(writers["stdout-write"], "read")),
    "late-write": async () => module(command(writers["late-write"], "write")),
    "never-ends": async () =>
      module(command(async () => new Promise<never>(() => undefined), "read")),
    slow: async () =>
      module(
        command(async () => {
          handlerStarted.resolve();
          await outsideHasWritten.promise;
        }, "read"),
      ),
    quiet: async () => module(command(() => undefined, "read")),
  },
});

describe("Stray output", () => {
  test.each([
    ["console-log", "from console.log\n", "not_applied"],
    ["stdout-write", "from stdout.write\n", "not_applied"],
    ["late-write", "bytes", "unknown"],
  ])(
    "from %s fails the Run as INTERNAL and reports what was written",
    async (name, text, outcome) => {
      const result = await testCli(cli).run([name]);

      expect(result).toMatchObject({
        exitCode: 5,
        stdout: "",
        envelope: { ok: false, error: { code: "INTERNAL", outcome } },
      });
      expect(result.thrown).toEqual(
        new Error(
          `Stray output: the handler, or code it calls, wrote ${JSON.stringify(text)} to the process's standard output, which carries only the Envelope`,
        ),
      );
    },
  );

  test("is not reported for a handler that writes nothing", async () => {
    const result = await testCli(cli).run(["quiet"]);

    expect(result).toMatchObject({ exitCode: 0, envelope: { ok: true } });
  });

  test("is not what other code writes while the handler works, such as a test runner's report", async () => {
    const real = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    onTestFinished(() => real.mockRestore());

    const running = testCli(cli).run(["slow"]);
    await handlerStarted.promise;
    process.stdout.write("test:start");
    outsideHasWritten.resolve();
    const result = await running;

    expect(result).toMatchObject({ exitCode: 0, envelope: { ok: true } });
    expect(real.mock.calls).toEqual([["test:start"]]);
  });

  test("restores the console and stdout after the Run", async () => {
    const log: unknown = Reflect.get(console, "log");
    const write: unknown = Reflect.get(process.stdout, "write");

    await testCli(cli).run(["console-log"]);

    expect(Reflect.get(console, "log")).toBe(log);
    expect(Reflect.get(process.stdout, "write")).toBe(write);
  });

  test("restores them after a Run whose handler never ended", async () => {
    const log: unknown = Reflect.get(console, "log");
    const write: unknown = Reflect.get(process.stdout, "write");

    const result = await testCli(cli).run(["never-ends", "--timeout", "100ms"]);

    expect(result.exitCode).toBe(4);
    expect(Reflect.get(console, "log")).toBe(log);
    expect(Reflect.get(process.stdout, "write")).toBe(write);
  });
});
