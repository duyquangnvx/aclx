import {
  defineCli,
  defineCommand,
  type DepsFactory,
  type Dirs,
  type ErrorCode,
  fail,
  type HostView,
  next,
} from "@aclx/core";
import { testCli } from "@aclx/core/testing";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

import { cli } from "./app/cli.ts";
import type { Api } from "./app/deps.ts";

const closeDeps = async () => import("./app/deps.ts");

const suggesting = () => fail("AUTH_REQUIRED", { command: next("close", { id: "1" }) });

describe("handler arguments", () => {
  test("deps is Register['deps'] without the factory's fail() results, beside warn and dirs", () => {
    defineCommand({
      description: "Peek",
      output: z.string(),
      execution: { effect: "read" },
      run: ({ deps, warn, dirs }) => {
        expect(deps).type.toBe<{ api: Api; region: "eu" }>();
        expect(warn).type.toBe<(message: string) => void>();
        expect(dirs).type.toBe<Dirs>();
        return deps.region;
      },
    });
  });

  test("plan receives deps too", () => {
    defineCommand({
      description: "Save",
      output: z.string(),
      execution: { effect: "write", idempotency: "none" },
      planOutput: z.string(),
      plan: ({ deps }) => deps.region,
      run: ({ plan }) => plan,
    });
  });
});

describe("a handler's fail()", () => {
  test("takes the command's declared codes and those the registered factory returns", () => {
    defineCommand({
      description: "Close",
      output: z.string(),
      execution: { effect: "read" },
      errors: ["NOT_FOUND"],
      run: ({ deps }) => (deps.region === "eu" ? fail("AUTH_REQUIRED") : fail("NOT_FOUND")),
    });
    defineCommand({
      description: "Close",
      output: z.string(),
      execution: { effect: "read" },
      run: () => fail("AUTH_REQUIRED"),
    });
  });

  test("takes the registered factory's codes in a plan too", () => {
    defineCommand({
      description: "Save",
      output: z.string(),
      execution: { effect: "write", idempotency: "keyed" },
      errors: ["NOT_FOUND"],
      planOutput: z.string(),
      plan: ({ deps }) => (deps.region === "eu" ? fail("AUTH_REQUIRED") : fail("NOT_FOUND")),
      run: ({ plan }) => plan,
    });
  });

  test("rejects a code neither declares", () => {
    expect(
      defineCommand({
        description: "Close",
        output: z.string(),
        execution: { effect: "read" },
        errors: ["NOT_FOUND"],
        run: () => fail("CONFLICT"),
      }),
    ).type.toRaiseError();
  });
});

async function refusing() {
  return fail("INVALID_INPUT", { issues: [{ path: ["id"], message: "Expected better" }] });
}

describe("defineCli's deps", () => {
  test("a registered CLI without a factory is an error naming the fix", () => {
    expect(defineCli({ name: "x", commands: {} })).type.toRaiseError(
      "Register['deps'] needs a factory: defineCli({ deps: { load: () => import('./deps.js') } })",
    );
  });

  test("a factory returning another shape is an error naming the fix", () => {
    expect(
      defineCli({
        name: "x",
        commands: {},
        deps: { load: async () => ({ default: () => ({ api: 1 }) }) },
      }),
    ).type.toRaiseError(
      "The deps module must default-export a factory (view: HostView) => Register['deps'] | fail(...)",
    );
  });

  test("a factory's fail() code missing from deps.errors is an error naming it", () => {
    expect(defineCli({ name: "x", commands: {}, deps: { load: closeDeps } })).type.toRaiseError(
      "The deps factory's fail('AUTH_REQUIRED') needs 'AUTH_REQUIRED' in deps.errors",
    );
  });

  test("a factory's fail() cannot suggest a command", () => {
    expect<DepsFactory<"AUTH_REQUIRED">>().type.not.toBeAssignableFrom(suggesting);
    expect<DepsFactory<"AUTH_REQUIRED">>().type.toBeAssignableFrom(() => fail("AUTH_REQUIRED"));
    expect(
      defineCli({
        name: "x",
        commands: {},
        deps: { errors: ["AUTH_REQUIRED"], load: async () => ({ default: suggesting }) },
      }),
    ).type.toRaiseError("The deps factory's fail() cannot suggest a command; only handlers do");
  });

  test("a factory cannot fail('INVALID_INPUT'), which reports on the input it never gets", () => {
    expect<DepsFactory>().type.not.toBeAssignableFrom(refusing);
    expect(
      defineCli({
        name: "x",
        commands: {},
        deps: { load: async () => ({ default: refusing }) },
      }),
    ).type.toRaiseError(
      "The deps factory cannot fail('INVALID_INPUT'), since it never gets the input; only a handler or a plan does",
    );
  });

  test("deps.errors takes only codes a handler may return", () => {
    expect(
      defineCli({ name: "x", commands: {}, deps: { errors: ["INTERNAL"], load: closeDeps } }),
    ).type.toRaiseError();
  });

  test("the factory receives the read-only Host view", () => {
    expect<HostView>().type.toBe<{
      readonly env: Readonly<Record<string, string | undefined>>;
      readonly cwd: string;
      readonly dirs: Dirs;
      readonly warn: (message: string) => void;
      readonly signal: AbortSignal;
    }>();
  });
});

describe("testCli", () => {
  test("a typed run's failures include the factory's declared codes", async () => {
    const result = await testCli(cli).run("close", { id: "1" });

    if (!result.envelope.ok) {
      expect(result.envelope.error.code).type.toBe<
        Extract<
          ErrorCode,
          | "NOT_FOUND"
          | "AUTH_REQUIRED"
          | "UNAVAILABLE"
          | "INVALID_INPUT"
          | "CONFIRMATION_REQUIRED"
          | "OUTPUT_LIMIT_EXCEEDED"
          | "DEADLINE_EXCEEDED"
          | "CANCELLED"
          | "STDOUT_CLOSED"
          | "INTERNAL"
          | "ARTIFACT_WRITE_FAILED"
        >
      >();
    }
  });

  test("the deps option takes a factory of the registered shape, per client or per Run", () => {
    const api: Api = { close: async () => true };

    expect(testCli).type.toBeCallableWith(cli, { deps: () => ({ api, region: "eu" as const }) });
    expect(testCli(cli).run).type.toBeCallableWith(["close", "1"], {
      deps: async () => fail("UNAVAILABLE", { cause: "network" }),
    });
    expect(testCli).type.not.toBeCallableWith(cli, { deps: () => ({ api }) });
    expect(testCli).type.not.toBeCallableWith(cli, { deps: { api, region: "eu" } });
    expect(testCli).type.not.toBeCallableWith(cli, { deps: () => fail("NOT_FOUND") });
  });
});
