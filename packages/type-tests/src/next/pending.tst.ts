import {
  collection,
  content,
  defineCommand,
  fail,
  next,
  page,
  type Pending,
  pending,
  t,
} from "@aclx/core";
import { assertOk, testCli } from "@aclx/core/testing";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

import { cli } from "./app/cli.ts";

const Job = z.object({
  id: z.string(),
  state: z.enum(["running", "done"]),
  range: z.tuple([z.number(), z.number()]).optional(),
});

const status = next("status");

const write = {
  description: "Start a job",
  execution: { effect: "write", idempotency: "none" },
} as const;

const read = { description: "Read a job", execution: { effect: "read" } } as const;

describe("pending()", () => {
  test("takes data and a Suggestion, both required", () => {
    expect(pending({ id: "1" }, status)).type.toBe<Pending<{ readonly id: "1" }>>();
    expect(pending).type.not.toBeCallableWith({ id: "1" });
    expect(pending).type.not.toBeCallableWith({ id: "1" }, "status");
    expect(pending).type.not.toBeCallableWith({ id: "1" }, undefined);
  });

  test("is returned beside a finished result and a failure, async or not", () => {
    defineCommand({
      ...write,
      input: { id: z.string() },
      output: Job,
      errors: ["CONFLICT"],
      run: ({ input: { id } }) => {
        if (id === "") return fail("CONFLICT");
        if (id === "1") return { id, state: "done" };
        return pending({ id, state: "running", range: [1, 2] }, next("close", { id }));
      },
    });
    defineCommand({
      ...write,
      input: { id: z.string() },
      output: Job,
      errors: ["CONFLICT"],
      run: async ({ input: { id } }) => {
        if (id === "") return fail("CONFLICT");
        if (id === "1") return { id, state: "done" };
        return pending({ id, state: "running", range: [1, 2] }, next("close", { id }));
      },
    });
  });

  test("takes the data of a scalar, a plain array, a union and a Resource type output", () => {
    defineCommand({ ...read, output: z.enum(["on", "off"]), run: () => pending("on", status) });
    defineCommand({
      ...read,
      output: z.enum(["on", "off"]),
      run: async () => pending("on", status),
    });
    defineCommand({ ...read, output: z.array(z.string()), run: () => pending(["a"], status) });
    defineCommand({
      ...read,
      output: z.union([z.object({ kind: z.literal("a") }), z.object({ size: z.number() })]),
      run: () => pending({ kind: "a" }, status),
    });
    defineCommand({
      ...read,
      output: t.file(),
      run: () => pending(content.bytes(new Uint8Array()), status),
    });
    defineCommand({
      ...read,
      output: z.object({ log: t.file(), more: z.array(t.file()), state: z.enum(["on", "off"]) }),
      run: () => pending({ log: new Uint8Array(), more: [new Uint8Array()], state: "on" }, status),
    });
  });

  test("rejects data that does not fit the output", () => {
    expect(
      defineCommand({ ...write, output: Job, run: () => pending({ id: "1", state: "x" }, status) }),
    ).type.toRaiseError(
      /'"x"' is not assignable to type '("running" \| "done"|"done" \| "running")'/,
    );
    expect(defineCommand).type.not.toBeCallableWith({
      ...write,
      output: Job,
      run: () => pending({ id: "1" }, status),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...write,
      output: Job,
      run: async () => pending({ id: 1, state: "done" }, status),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output: z.object({ log: t.file() }),
      run: () => pending({ log: 1 }, status),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output: z.object({ data: z.string(), next: z.string() }),
      run: () => pending("a", status),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output: z.object({ note: z.string().optional() }),
      run: () => pending({ note: 1 }, status),
    });
  });

  test("rejects a Collection", () => {
    const output = collection(z.object({ id: z.string() }));
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output,
      run: () => pending(page([{ id: "1" }]), status),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output,
      run: () => pending([{ id: "1" }], status),
    });
  });

  test("is not a plan's result", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...write,
      output: z.null(),
      planOutput: z.object({ steps: z.number() }),
      plan: () => pending({ steps: 1 }, status),
      run: () => null,
    });
  });
});

describe("a typed run", () => {
  test("reads next on a success, and never on a dry run", async () => {
    const real = await testCli(cli).run("close", { id: "1" });
    assertOk(real);
    expect(real.envelope.data).type.toBe<{ id: string; closed: boolean }>();
    expect(real.envelope.next?.command).type.toBe<string | undefined>();
    expect(real.envelope.next?.argv).type.toBe<readonly string[] | undefined>();

    const dry = await testCli(cli).run("close", { id: "1" }, { flags: { dryRun: true } });
    assertOk(dry);
    expect(dry.envelope.next).type.toBe<undefined>();
  });
});

function started(id: string): Pending<{ readonly id: string; readonly state: "running" }> {
  return pending({ id, state: "running" }, status);
}

test("Pending names the result of a helper", () => {
  defineCommand({ ...write, output: Job, run: () => started("1") });
});
