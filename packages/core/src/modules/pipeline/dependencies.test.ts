import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { z } from "zod";
import { describe, expect, test } from "vitest";

import { type Cli, fail, type LoadedCommand } from "../../index.ts";
import { assertOk, testCli } from "../../testing.ts";

type View = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly dirs: { readonly config: string; readonly cache: string };
  readonly warn: (message: string) => void;
};

const greeting = z.object({ greeting: z.string() });

function reading(run: LoadedCommand["run"], output: z.ZodType = greeting): LoadedCommand {
  return { description: "Read", output, execution: { effect: "read" }, errors: [], run };
}

function cliWith(command: LoadedCommand, factory: (view: View) => unknown): Cli {
  return {
    name: "fixture",
    commands: { cmd: async () => ({ default: command }) },
    deps: { errors: ["UNAVAILABLE"], load: async () => ({ default: factory }) },
  };
}

describe("the Dependencies factory", () => {
  test("builds what the handler receives as deps from the Run's env and cwd", async () => {
    const cwd = join("/", "work");
    const cli = cliWith(
      reading(({ deps }) => deps),
      ({ env }) => ({ greeting: `hello ${env["NAME"] ?? "?"}` }),
    );

    const result = await testCli(cli, { env: { NAME: "Ada" }, cwd }).run(["cmd"]);

    expect(result.envelope).toMatchObject({ ok: true, data: { greeting: "hello Ada" } });
  });
});

describe("dirs", () => {
  const echoDirs = reading(({ dirs }) => dirs, z.object({ config: z.string(), cache: z.string() }));

  test("are the XDG defaults under the test client's own home inside its temporary directory", async () => {
    const seen: View["dirs"][] = [];
    const cli = cliWith(echoDirs, ({ dirs }) => {
      seen.push(dirs);
      return {};
    });

    const result = await testCli(cli).run(["cmd"]);

    assertOk(result);
    const { config, cache } = z
      .object({ config: z.string(), cache: z.string() })
      .parse(result.envelope.data);
    const home = dirname(dirname(config));
    expect(basename(home)).toBe("home");
    expect(basename(dirname(home))).toMatch(/^aclx-test-/v);
    expect(dirname(dirname(home))).toBe(dirname(join(tmpdir(), "x")));
    expect([config, cache]).toEqual([
      join(home, ".config", "fixture"),
      join(home, ".cache", "fixture"),
    ]);
    expect(seen).toEqual([{ config, cache }]);
    expect(existsSync(config)).toBe(false);
  });

  test("follow XDG_CONFIG_HOME and XDG_CACHE_HOME", async () => {
    const env = {
      XDG_CONFIG_HOME: join(tmpdir(), "xdg-config"),
      XDG_CACHE_HOME: join(tmpdir(), "xdg-cache"),
    };

    const result = await testCli(
      cliWith(echoDirs, () => ({})),
      { env },
    ).run(["cmd"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        config: join(tmpdir(), "xdg-config", "fixture"),
        cache: join(tmpdir(), "xdg-cache", "fixture"),
      },
    });
  });

  test("give way to <BIN>_CONFIG_DIR and <BIN>_CACHE_DIR, a relative one resolved against cwd", async () => {
    const cwd = join(tmpdir(), "project");
    const env = { FIXTURE_CONFIG_DIR: "conf", FIXTURE_CACHE_DIR: join(tmpdir(), "cached") };

    const result = await testCli(
      cliWith(echoDirs, () => ({})),
      { env, cwd },
    ).run(["cmd"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { config: join(cwd, "conf"), cache: join(tmpdir(), "cached") },
    });
  });
});

const RUN_ID = "019b76da-a800-7000-8000-000000000000";

const realFactory = (): object => {
  throw new Error("the real factory must not run");
};

function recorder() {
  const events: string[] = [];
  const factory = (): object => {
    events.push("build");
    return {
      greeting: "hi",
      [Symbol.asyncDispose]: async () => {
        events.push("dispose");
      },
    };
  };
  return { events, factory };
}

describe("when the factory runs", () => {
  test("once per Run that reaches its handler, before the handler, disposed after it", async () => {
    const { events, factory } = recorder();
    const command = reading(({ deps }) => {
      events.push("run");
      return deps;
    });
    const client = testCli(cliWith(command, factory));

    await client.run(["cmd"]);
    const second = await client.run(["cmd"]);

    expect(second.envelope).toMatchObject({ ok: true, data: { greeting: "hi" } });
    expect(events).toEqual(["build", "run", "dispose", "build", "run", "dispose"]);
  });

  test("never for invalid input, a missing --yes or a Discovery flag", async () => {
    const { events, factory } = recorder();
    const command: LoadedCommand = {
      description: "Remove",
      input: { id: z.string() },
      output: greeting,
      execution: { effect: "destructive", idempotency: "natural" },
      errors: [],
      run: ({ deps }) => deps,
    };
    const client = testCli(cliWith(command, factory));

    const invalid = await client.run(["cmd"]);
    const unconfirmed = await client.run(["cmd", "--id", "1"]);
    const context = await client.run(["cmd", "--context"]);

    expect(invalid.envelope).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(unconfirmed.envelope).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
    expect(context.envelope).toMatchObject({ ok: true, data: { name: "fixture" } });
    expect(events).toEqual([]);
  });

  test("before plan on --dry-run, disposed after it", async () => {
    const { events, factory } = recorder();
    const command: LoadedCommand = {
      description: "Save",
      output: greeting,
      execution: { effect: "write", idempotency: "none" },
      errors: [],
      plan: ({ deps }) => {
        events.push("plan");
        return deps;
      },
      run: () => ({ greeting: "unused" }),
    };

    const result = await testCli(cliWith(command, factory)).run(["cmd", "--dry-run"]);

    expect(result.envelope).toMatchObject({ ok: true, plan: { greeting: "hi" } });
    expect(events).toEqual(["build", "plan", "dispose"]);
  });

  test("disposes after a handler that throws", async () => {
    const { events, factory } = recorder();
    const command = reading(() => {
      throw new Error("boom");
    });

    const result = await testCli(cliWith(command, factory)).run(["cmd"]);

    expect(result.envelope).toMatchObject({ error: { code: "INTERNAL" } });
    expect(events).toEqual(["build", "dispose"]);
  });
});

describe("a factory that fails", () => {
  const handlerRuns: string[] = [];
  const command = reading(() => {
    handlerRuns.push("run");
    return { greeting: "unreached" };
  });

  test("by throwing fails the Run as INTERNAL, not_started, without running the handler", async () => {
    const result = await testCli(
      cliWith(command, () => {
        throw new Error("no database at postgres://secret");
      }),
    ).run(["cmd"]);

    expect(result.exitCode).toBe(5);
    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in cmd",
        outcome: "not_started",
        recovery: { strategy: "none" },
      },
      meta: { runId: RUN_ID, durationMs: 0, warnings: [] },
    });
    expect(result.stderr).not.toContain("secret");
    expect(result.thrown).toEqual(new Error("no database at postgres://secret"));
    expect(handlerRuns).toEqual([]);
  });

  test("by returning fail() with a declared code reports that code, not_started", async () => {
    const result = await testCli(
      cliWith(command, () => fail("UNAVAILABLE", { cause: "network" })),
    ).run(["cmd"]);

    expect(result.exitCode).toBe(4);
    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        outcome: "not_started",
        recovery: { strategy: "retry" },
        details: { cause: "network" },
      },
    });
    expect(handlerRuns).toEqual([]);
  });

  test("by returning fail() with an undeclared code is INTERNAL", async () => {
    const result = await testCli(cliWith(command, () => fail("NOT_FOUND"))).run(["cmd"]);

    expect(result.envelope).toMatchObject({
      error: { code: "INTERNAL", outcome: "not_started" },
    });
    expect(result.thrown).toEqual(
      new TypeError(
        "fail('NOT_FOUND') in the Dependencies factory needs 'NOT_FOUND' in defineCli's deps.errors",
      ),
    );
  });

  test("by writing to standard output is INTERNAL", async () => {
    const result = await testCli(
      cliWith(command, () => {
        // oxlint-disable-next-line no-console -- The factory writes Stray output on purpose.
        console.log("connecting");
        return {};
      }),
    ).run(["cmd"]);

    expect(result.envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_started" } });
    expect(result.stdout).toBe("");
  });

  test("when its module fails to load is INTERNAL", async () => {
    const cli: Cli = {
      name: "fixture",
      commands: { cmd: async () => ({ default: command }) },
      deps: {
        load: async () => {
          throw new Error("Cannot find package 'pg'");
        },
      },
    };

    const result = await testCli(cli).run(["cmd"]);

    expect(result.envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_started" } });
  });
});

describe("warnings", () => {
  test("warn() from the factory and the handler adds APP_WARNING entries in order", async () => {
    const command = reading(({ deps, warn }) => {
      warn("using a cached token");
      return deps;
    });
    const cli = cliWith(command, ({ warn }) => {
      warn("config file is world-readable");
      return { greeting: "hi" };
    });

    const result = await testCli(cli).run(["cmd"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      meta: {
        warnings: [
          { code: "APP_WARNING", message: "config file is world-readable" },
          { code: "APP_WARNING", message: "using a cached token" },
        ],
      },
    });
  });

  test("a failing disposal is a DISPOSE_FAILED warning, not a failed Run", async () => {
    const cli = cliWith(
      reading(({ deps }) => deps),
      () => ({
        greeting: "hi",
        [Symbol.asyncDispose]: async () => {
          throw new Error("pool already closed");
        },
      }),
    );

    const result = await testCli(cli).run(["cmd"]);

    expect(result.exitCode).toBe(0);
    expect(result.envelope).toEqual({
      ok: true,
      data: { greeting: "hi" },
      meta: {
        runId: RUN_ID,
        durationMs: 0,
        warnings: [{ code: "DISPOSE_FAILED", message: "Disposing the Dependencies failed" }],
      },
    });
  });
});

describe("testCli's deps option", () => {
  const command = reading(({ deps }) => deps);

  test("replaces the factory for every Run of a client, building it anew each Run", async () => {
    let builds = 0;
    const client = testCli(cliWith(command, realFactory), {
      deps: () => ({ greeting: `build ${String(++builds)}` }),
    });

    await client.run(["cmd"]);
    const second = await client.run(["cmd"]);

    expect(second.envelope).toMatchObject({ ok: true, data: { greeting: "build 2" } });
  });

  test("replaces the factory for one Run, over the client's", async () => {
    const client = testCli(cliWith(command, realFactory), { deps: () => ({ greeting: "client" }) });

    const result = await client.run(["cmd"], { deps: () => ({ greeting: "run" }) });

    expect(result.envelope).toMatchObject({ ok: true, data: { greeting: "run" } });
  });

  test("keeps the CLI's declared codes for the replacement's fail()", async () => {
    const result = await testCli(cliWith(command, realFactory), {
      deps: () => fail("UNAVAILABLE", { cause: "network" }),
    }).run(["cmd"]);

    expect(result.envelope).toMatchObject({ error: { code: "UNAVAILABLE" } });
  });
});
