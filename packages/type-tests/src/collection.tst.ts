import {
  type Collection,
  collection,
  defineCommand,
  type OutputFlags,
  type Page,
  page,
} from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const Issue = z.object({ id: z.number(), title: z.string(), state: z.string() });

const read = { effect: "read" } as const;

describe("collection()", () => {
  test("takes only a z.object item", () => {
    expect(collection).type.toBeCallableWith(Issue);
    expect(collection).type.not.toBeCallableWith(z.string());
    expect(collection).type.not.toBeCallableWith(z.array(Issue));
  });

  test("takes only item keys in fields.default, at least one", () => {
    expect(collection).type.toBeCallableWith(Issue, { fields: { default: ["id", "title"] } });
    expect(collection).type.not.toBeCallableWith(Issue, { fields: { default: ["body"] } });
    expect(collection).type.not.toBeCallableWith(Issue, { fields: { default: [] } });
  });

  test("is paginated when it declares pagination", () => {
    expect(collection(Issue)).type.toBe<Collection<typeof Issue, false>>();
    expect(collection(Issue, { pagination: { defaultLimit: 20, maxLimit: 100 } })).type.toBe<
      Collection<typeof Issue, true>
    >();
    expect(collection).type.not.toBeCallableWith(Issue, {
      pagination: { defaultLimit: 20, maxLimit: 100, consistency: "eventual" },
    });
  });
});

describe("a Collection command", () => {
  test("returns a page of items", () => {
    expect(defineCommand).type.toBeCallableWith({
      description: "List",
      output: collection(Issue),
      execution: read,
      run: () => page([{ id: 1, title: "First", state: "open" }]),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      description: "List",
      output: collection(Issue),
      execution: read,
      run: () => [{ id: 1, title: "First", state: "open" }],
    });
    expect(defineCommand).type.not.toBeCallableWith({
      description: "List",
      output: collection(Issue),
      execution: read,
      run: () => page([{ id: "1", title: "First", state: "open" }]),
    });
  });

  test("gets the applied fields, and paging only when paginated", () => {
    defineCommand({
      description: "List",
      output: collection(Issue),
      execution: read,
      run: (args) => {
        expect(args.fields).type.toBe<readonly ("id" | "title" | "state")[]>();
        expect(args).type.not.toHaveProperty("paging");
        return page([]);
      },
    });
    defineCommand({
      description: "List",
      output: collection(Issue, { pagination: { defaultLimit: 20, maxLimit: 100 } }),
      execution: read,
      run: ({ paging }) => {
        expect(paging).type.toBe<{ readonly limit: number; readonly cursor: string | undefined }>();
        return page([], { nextCursor: "next", total: 0 });
      },
    });
  });

  test("gets no fields when the output is not a Collection", () => {
    defineCommand({
      description: "Show",
      output: Issue,
      execution: read,
      run: (args) => {
        expect(args).type.not.toHaveProperty("fields");
        return { id: 1, title: "First", state: "open" };
      },
    });
  });

  test("must have the Collection as its whole output", () => {
    const output = z.object({ issues: collection(Issue) });
    expect(defineCommand).type.not.toBeCallableWith({
      description: "List",
      output,
      execution: read,
      run: () => ({ issues: [] }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      description: "List",
      output,
      execution: read,
      run: () => ({ issues: page([]) }),
    });
  });

  test("takes pagination only on a read command", () => {
    const write = { effect: "write", idempotency: "natural" } as const;
    expect(defineCommand).type.toBeCallableWith({
      description: "Import",
      output: collection(Issue),
      execution: write,
      run: () => page([]),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      description: "Import",
      output: collection(Issue, { pagination: { defaultLimit: 20, maxLimit: 100 } }),
      execution: write,
      run: () => page([]),
    });
  });
});

describe("page()", () => {
  test("takes an optional next cursor and total", () => {
    expect(page([1])).type.toBe<Page<number>>();
    expect(page).type.toBeCallableWith([1], { nextCursor: null });
    expect(page).type.not.toBeCallableWith([1], { nextCursor: 2 });
    expect(page).type.not.toBeCallableWith([1], { total: "2" });
  });
});

describe("OutputFlags", () => {
  test("allow --output on a Collection", () => {
    expect<OutputFlags<Collection<typeof Issue, true>>>().type.toBe<{
      readonly output?: string;
    }>();
  });
});
