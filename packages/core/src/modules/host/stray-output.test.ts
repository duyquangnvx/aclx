import process from "node:process";
import { Readable } from "node:stream";

import { z } from "zod";
import { describe, expect, onTestFinished, test, vi } from "vitest";

import { type Cli, collection, defineCli, defineCommand, page, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import type { Interrupt } from "./host.ts";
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

function print(): boolean {
  return process.stdout.write("loading\n");
}

const printing = z.string().refine(print);

async function* chunks() {
  await Promise.resolve();
  print();
  yield "text";
}

const loadingAfresh = async () => {
  await import("./tests/prints-while-loading.ts");
  return module(command(() => undefined, "read"));
};

function cliWith(rest: Partial<LoadedCommand>): Cli {
  const built: LoadedCommand = { ...command(() => undefined, "read"), ...rest };
  return { name: "fixture", commands: { cmd: async () => module(built) } };
}

function strayOutput(text: string): Error {
  return new Error(
    `Stray output: code of the CLI wrote ${JSON.stringify(text)} to the process's standard output, which carries only the Envelope`,
  );
}

async function strayIn(
  noisy: Cli,
  argv: readonly string[],
  env: Readonly<Record<string, string>> = {},
): Promise<Error> {
  const [run] = await Promise.allSettled([testCli(noisy, { env }).run(argv)]);
  if (run.status === "rejected" && run.reason instanceof Error) return run.reason;
  throw new Error("Expected the run to reject with Stray output");
}

describe("Stray output", () => {
  test.each([
    ["console-log", "from console.log\n"],
    ["stdout-write", "from stdout.write\n"],
    ["late-write", "bytes"],
  ])("from %s rejects the run with an error that leads to the write", async (name, text) => {
    const stray = await strayIn(cli, [name]);

    expect(stray).toEqual(strayOutput(text));
    expect(stray.stack?.split("\n")[1]).toContain("stray-output.test.ts");
  });

  test.each<[string, Cli, readonly string[]]>([
    [
      "confirm",
      cliWith({
        execution: { effect: "destructive", idempotency: "none", confirm: () => !print() },
      }),
      ["cmd"],
    ],
    ["the input schema", cliWith({ input: { id: printing } }), ["cmd", "--id", "x"]],
    ["output", cliWith({ output: z.object({ id: printing }), run: () => ({ id: "x" }) }), ["cmd"]],
    [
      "the item schema of a Collection",
      cliWith({
        output: collection(z.object({ id: printing })),
        run: () => page([{ id: "x" }]),
      }),
      ["cmd"],
    ],
    ["a Setting's schema", { ...cliWith({}), settings: { server: printing } }, ["cmd"]],
    [
      "a returned stream",
      cliWith({
        output: t.file({ mimeType: "text/plain" }),
        run: () => Readable.from(chunks()),
      }),
      ["cmd", "--output", "-"],
    ],
    [
      "the module of a command that loads",
      { name: "fixture", commands: { cmd: loadingAfresh } },
      ["cmd"],
    ],
    [
      "the module of a command that loads for --help",
      { name: "fixture", commands: { cmd: loadingAfresh } },
      ["cmd", "--help"],
    ],
    [
      "the context extension",
      {
        ...cliWith({}),
        context: () => {
          print();
          return null;
        },
      },
      ["--context"],
    ],
  ])("from %s rejects the run", async (_, noisy, argv) => {
    vi.resetModules();

    expect(await strayIn(noisy, argv, { FIXTURE_SERVER: "x" })).toEqual(strayOutput("loading\n"));
  });

  test("is reported before what the handler threw, which is the cause", async () => {
    const thrown = new Error("boom");
    const noisy = cliWith({
      run: () => {
        print();
        throw thrown;
      },
    });

    expect(await strayIn(noisy, ["cmd"])).toMatchObject({ cause: thrown });
  });

  test("is reported for a handler that the framework stopped waiting for", async () => {
    const noisy = cliWith({
      run: async () => {
        print();
        return new Promise<never>(() => undefined);
      },
    });

    expect(await strayIn(noisy, ["cmd", "--timeout", "100ms"])).toEqual(strayOutput("loading\n"));
  });

  test("is reported for a listener that an Interrupt from outside the Run calls", async () => {
    const started = Promise.withResolvers<void>();
    const noisy = cliWith({
      run: async ({ signal }) => {
        const stopped = Promise.withResolvers<object>();
        signal.addEventListener("abort", () => {
          print();
          stopped.resolve({});
        });
        started.resolve();
        return stopped.promise;
      },
    });
    const listening = Promise.withResolvers<(signal: Interrupt) => void>();
    const ended = Promise.allSettled([
      testCli(noisy).run(["cmd"], { interrupts: listening.resolve }),
    ]);

    await started.promise;
    const send = await listening.promise;
    send("SIGINT");

    expect(await ended).toEqual([{ status: "rejected", reason: strayOutput("loading\n") }]);
  });

  test("is reported only for the Run that wrote it, when several go on", async () => {
    const [noisy, quiet, other] = await Promise.allSettled([
      testCli(cli).run(["late-write"]),
      testCli(cli).run(["quiet"]),
      testCli(cli).run(["stdout-write"]),
    ]);

    expect(noisy).toEqual({ status: "rejected", reason: strayOutput("bytes") });
    expect(quiet).toMatchObject({ status: "fulfilled", value: { exitCode: 0 } });
    expect(other).toEqual({ status: "rejected", reason: strayOutput("from stdout.write\n") });
  });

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

    await strayIn(cli, ["console-log"]);

    expect(Reflect.get(console, "log")).toBe(log);
    expect(Reflect.get(process.stdout, "write")).toBe(write);
  });

  test("restores them after a run that rejects for another reason", async () => {
    const log: unknown = Reflect.get(console, "log");
    const write: unknown = Reflect.get(process.stdout, "write");
    const throwing: Cli = {
      get name(): string {
        throw new Error("no name");
      },
      commands: cli.commands,
    };

    await expect(testCli(throwing).run(["quiet"])).rejects.toThrow("no name");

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
