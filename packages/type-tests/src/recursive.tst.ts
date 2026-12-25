import { collection, defineCommand, page, t } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const Folder = z.object({
  name: z.string(),
  state: z.enum(["open", "closed"]),
  get folders() {
    return z.array(Folder);
  },
});

const read = { description: "Read a tree", execution: { effect: "read" } } as const;

describe("an output schema that refers to itself", () => {
  test("types the returned value at every depth", () => {
    defineCommand({
      ...read,
      output: Folder,
      run: () => ({
        name: "a",
        state: "open",
        folders: [{ name: "b", state: "closed", folders: [] }],
      }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output: Folder,
      run: () => ({
        name: "a",
        state: "open",
        folders: [{ name: 1, state: "closed", folders: [] }],
      }),
    });
  });

  test("may sit in a Collection, in a plan and beside a Resource type", () => {
    const folder = { name: "a", state: "open", folders: [] } as const;
    defineCommand({ ...read, output: collection(Folder), run: () => page([folder]) });
    defineCommand({
      description: "Move",
      execution: { effect: "write", idempotency: "none" },
      output: z.null(),
      planOutput: Folder,
      plan: () => folder,
      run: ({ plan }) => {
        expect(plan.folders[0]?.folders[0]?.name).type.toBe<string | undefined>();
        return null;
      },
    });
    const output = z.object({ file: t.file(), root: Folder });
    defineCommand({
      ...read,
      output,
      run: () => ({ file: new Uint8Array(), root: folder }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output,
      run: () => ({ file: "report.pdf", root: folder }),
    });
  });
});

test("an input schema that refers to itself types the input at every depth", () => {
  defineCommand({
    ...read,
    input: { root: Folder, raw: z.json() },
    output: z.null(),
    run: ({ input }) => {
      expect(input.root.folders[0]?.folders[0]?.name).type.toBe<string | undefined>();
      return null;
    },
  });
});

test("z.json() in an output takes any JSON value", () => {
  const output = z.object({ raw: z.json() });
  const names: readonly string[] = ["a"];
  defineCommand({ ...read, output, run: () => ({ raw: 1 }) });
  defineCommand({ ...read, output, run: () => ({ raw: { names, deep: [{ last: null }] } }) });
  expect(defineCommand).type.not.toBeCallableWith({
    ...read,
    output,
    run: () => ({ raw: { made: new Date() } }),
  });
  expect(defineCommand).type.not.toBeCallableWith({
    ...read,
    output,
    run: () => ({ raw: { get: () => 1 } }),
  });
});

test("a Resource type is found eight levels down", () => {
  const four = z.object({ e: z.object({ f: z.object({ g: z.object({ h: t.file() }) }) }) });
  const eight = z.object({ a: z.object({ b: z.object({ c: z.object({ d: four }) }) }) });
  defineCommand({
    ...read,
    output: eight,
    run: () => ({ a: { b: { c: { d: { e: { f: { g: { h: new Uint8Array() } } } } } } } }),
  });
  expect(defineCommand).type.not.toBeCallableWith({
    ...read,
    output: eight,
    run: () => ({ a: { b: { c: { d: { e: { f: { g: { h: "report.pdf" } } } } } } } }),
  });
});
