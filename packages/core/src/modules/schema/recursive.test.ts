import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { collection, defineCli, defineCommand, fail, page, t } from "../../index.ts";
import { checkCli, testCli } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";

const PACKAGE_ROOT = fileURLToPath(new URL("../../..", import.meta.url));

const Folder = z.object({
  name: z.string(),
  get folders() {
    return z.array(Folder);
  },
});

const Step = z.object({
  title: z.string(),
  get next() {
    return Step.optional();
  },
});

const read = { description: "Read a tree", execution: { effect: "read" } } as const;

const tree = { name: "a", folders: [{ name: "b", folders: [] }] };

function cliOf(command: LoadedCommand) {
  return defineCli({
    name: "fixture",
    docs: false,
    changelog: false,
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  });
}

async function run(command: LoadedCommand, argv: readonly string[]) {
  return testCli(cliOf(command)).run(["cmd", ...argv]);
}

describe("an output schema that refers to itself", () => {
  const folder = defineCommand({ ...read, output: Folder, run: () => tree });
  const step = defineCommand({
    ...read,
    output: Step,
    run: () => ({ title: "one", next: { title: "two" } }),
  });

  test("is checked and written as data at every depth", async () => {
    expect((await run(folder, [])).envelope).toMatchObject({ ok: true, data: tree });
    const wrong = defineCommand({
      ...read,
      output: Folder,
      // @ts-expect-error -- A wrong value deep in the tree is a type error too.
      run: () => ({ name: "a", folders: [{ name: 1, folders: [] }] }),
    });
    expect((await run(wrong, [])).envelope).toMatchObject({
      ok: false,
      error: { code: "INTERNAL" },
    });
  });

  test("is described by --schema with a reference to itself", async () => {
    expect((await run(folder, ["--schema"])).envelope).toMatchObject({
      ok: true,
      data: {
        output: {
          data: { properties: { name: { type: "string" }, folders: { items: { $ref: "#" } } } },
        },
      },
    });
  });

  test("is listed by --help down to where it repeats", async () => {
    expect((await run(folder, ["--help"])).stdout).toMatch(
      /^ {2}folders +array; not for --value$/mv,
    );
    expect((await run(step, ["--help"])).stdout).toMatch(/^ {2}next +object; not for --value$/mv);
  });

  test("is listed by --help in a few lines however many ways it refers to itself", async () => {
    const operator = <const Name extends string>(name: Name) =>
      z.object({
        op: z.literal(name),
        get left(): z.ZodType {
          return Expression;
        },
        get right(): z.ZodType {
          return Expression;
        },
      });
    const names = ["add", "sub", "mul", "div", "mod", "pow", "min", "max"];
    const Expression: z.ZodType = z.union([z.number(), ...names.map(operator)]);
    const command = defineCommand({
      ...read,
      output: z.object({ root: Expression }),
      run: () => ({ root: 1 }),
    });
    const { stdout } = await run(command, ["--help"]);
    expect(stdout).toMatch(/^ {2}root\.left +number or object; not for --value$/mv);
    expect(stdout.split("\n").length).toBeLessThan(20);
  });

  test("may refer to itself through z.lazy()", async () => {
    const Lazy: z.ZodType = z.object({ title: z.string(), next: z.lazy(() => Lazy).optional() });
    const command = defineCommand({
      ...read,
      output: Lazy,
      run: () => ({ title: "one", next: { title: "two" } }),
    });
    expect((await run(command, ["--value", "next.title"])).stdout).toBe("two\n");
    expect((await run(command, ["--help"])).stdout).toMatch(
      /^ {2}next +object; not for --value$/mv,
    );
  });

  test("gives --value any scalar inside it", async () => {
    expect((await run(step, ["--value", "next.title"])).stdout).toBe("two\n");
  });

  test("may be the item of a Collection", async () => {
    const list = defineCommand({ ...read, output: collection(Folder), run: () => page([tree]) });
    expect((await run(list, [])).envelope).toMatchObject({ ok: true, data: [tree] });
  });

  test("may sit beside a Resource type", async () => {
    const command = defineCommand({
      ...read,
      output: z.object({ report: t.file(), root: Folder }),
      run: () => ({ report: new Uint8Array([1]), root: tree }),
    });
    expect((await run(command, [])).envelope).toMatchObject({
      ok: true,
      data: { report: { size: 1 }, root: tree },
    });
    expect((await run(command, ["--schema"])).envelope).toMatchObject({
      ok: true,
      data: { output: { data: { properties: { report: { "aclx-type": "file" } } } } },
    });
  });
});

describe("an input schema that refers to itself", () => {
  const command = defineCommand({
    ...read,
    input: { root: Folder, step: Step.optional() },
    output: z.object({ names: z.array(z.string()) }),
    run: ({ input }) =>
      input.root.name === "bad"
        ? fail("INVALID_INPUT", {
            issues: [{ path: ["root", "folders", 0, "name"], message: "Taken" }],
          })
        : { names: [input.root.name, ...input.root.folders.map((folder) => folder.name)] },
  });

  test("takes JSON text in its flag", async () => {
    expect((await run(command, ["--root", JSON.stringify(tree)])).envelope).toMatchObject({
      ok: true,
      data: { names: ["a", "b"] },
    });
  });

  test("reports a wrong value deep inside by its path", async () => {
    const wrong = { name: "a", folders: [{ name: 1, folders: [] }] };
    expect((await run(command, ["--root", JSON.stringify(wrong)])).envelope).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", issues: [{ path: ["root", "folders", 0, "name"] }] },
    });
  });

  test("lets the handler name a place deep inside", async () => {
    const bad = { ...tree, name: "bad" };
    expect((await run(command, ["--root", JSON.stringify(bad)])).envelope).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", issues: [{ path: ["root", "folders", 0, "name"] }] },
    });
  });

  test("passes checkCli, with --help and --schema", async () => {
    expect(await checkCli(cliOf(command), { packageRoot: PACKAGE_ROOT })).toEqual([]);
    expect((await run(command, ["--help"])).stdout).toMatch(/--root <json>/v);
  });
});

test("z.json() and schemas that refer to each other work in input and output", async () => {
  const Person = z.object({
    name: z.string(),
    get teams() {
      return z.array(Team);
    },
  });
  const Team = z.object({
    get lead() {
      return Person.nullable();
    },
  });
  const person = { name: "a", teams: [{ lead: { name: "b", teams: [{ lead: null }] } }] };
  const command = defineCommand({
    ...read,
    input: { person: Person, raw: z.json() },
    output: z.object({ person: Person, raw: z.json() }),
    run: ({ input }) => input,
  });
  const result = await run(command, ["--person", JSON.stringify(person), "--raw", '{"a":[1]}']);
  expect(result.envelope).toMatchObject({ ok: true, data: { person, raw: { a: [1] } } });
  expect(await checkCli(cliOf(command), { packageRoot: PACKAGE_ROOT })).toEqual([]);
});

test("--help names the kinds of value z.json() takes", async () => {
  const command = defineCommand({
    ...read,
    output: z.object({ raw: z.json() }),
    run: () => ({ raw: 1 }),
  });
  expect((await run(command, ["--help"])).stdout).toMatch(
    /^ {2}raw +string or number or boolean or null or array or object; not for --value$/mv,
  );
});

test("defineCommand rejects a Resource type inside a schema that refers to itself", () => {
  const Album = z.object({
    cover: t.file().optional(),
    get albums() {
      return z.array(Album);
    },
  });
  expect(() =>
    // @ts-expect-error -- TypeScript cannot type this output either.
    defineCommand({
      ...read,
      output: z.object({ root: Album }),
      run: () => ({ root: { albums: [] } }),
    }),
  ).toThrow(
    "defineCommand: output field 'root.albums' refers back to a schema that holds a Resource type; a schema that refers to itself may hold only plain data",
  );
  expect(() =>
    defineCommand({ ...read, input: { root: Album }, output: z.null(), run: () => null }),
  ).toThrow(
    "defineCommand: input field 'root.albums' refers back to a schema that holds a Resource type; a schema that refers to itself may hold only plain data",
  );
});
