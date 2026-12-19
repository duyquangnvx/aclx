import { describe, expect, test } from "vitest";
import { z } from "zod";

import { collection, defineCommand, page } from "../../index.ts";

const Issue = z.object({ id: z.number(), title: z.string() });

const read = { effect: "read" } as const;
const write = { effect: "write", idempotency: "natural" } as const;

describe("collection()", () => {
  test("throws on an item that is not a z.object", () => {
    // @ts-expect-error -- A non-object item is a type error too.
    expect(() => collection(z.string())).toThrow("collection() expected its item to be a z.object");
  });

  test("throws on a fields.default name the item lacks", () => {
    // @ts-expect-error -- A wrong name in fields.default is a type error too.
    expect(() => collection(Issue, { fields: { default: ["id", "body"] } })).toThrow(
      "collection() expected fields.default to name keys of the item (id, title), got id, body",
    );
  });

  test("throws on an empty fields.default", () => {
    // @ts-expect-error -- An empty fields.default is a type error too.
    expect(() => collection(Issue, { fields: { default: [] } })).toThrow(
      "collection() expected fields.default to name keys of the item (id, title), got none",
    );
  });

  test.each([
    [{ defaultLimit: 0, maxLimit: 10 }],
    [{ defaultLimit: 20, maxLimit: 10 }],
    [{ defaultLimit: 1.5, maxLimit: 10 }],
  ])("throws on pagination %j", (pagination) => {
    expect(() => collection(Issue, { pagination })).toThrow(
      "collection() expected defaultLimit and maxLimit to be positive whole numbers",
    );
  });
});

describe("page()", () => {
  test.each([[-1], [0.5]])("throws on a total of %d", (total) => {
    expect(() => page([], { total })).toThrow("page() expected total to be a whole number >= 0");
  });
});

const run = () => page([]);

describe("defineCommand() with a Collection", () => {
  const nested = "defineCommand() expected a collection() to be the whole output";

  test("throws on a Collection inside an object", () => {
    const output = z.object({ issues: collection(Issue) });
    // @ts-expect-error -- A nested Collection is a type error too.
    expect(() => defineCommand({ description: "List", output, execution: read, run })).toThrow(
      nested,
    );
  });

  test("throws on a Collection made optional", () => {
    const output = collection(Issue).optional();
    // @ts-expect-error -- A nested Collection is a type error too.
    expect(() => defineCommand({ description: "List", output, execution: read, run })).toThrow(
      nested,
    );
  });

  test("throws on a Collection in a union", () => {
    const output = z.union([z.string(), collection(Issue)]);
    // @ts-expect-error -- A nested Collection is a type error too.
    expect(() => defineCommand({ description: "List", output, execution: read, run })).toThrow(
      nested,
    );
  });

  test("throws on a Collection as a field of the items", () => {
    const output = collection(z.object({ children: collection(Issue) }));
    // @ts-expect-error -- A nested Collection is a type error too.
    expect(() => defineCommand({ description: "List", output, execution: read, run })).toThrow(
      nested,
    );
  });

  test("throws on a paginated Collection on a command that is not read", () => {
    const output = collection(Issue, { pagination: { defaultLimit: 10, maxLimit: 100 } });
    // @ts-expect-error -- Pagination on a write command is a type error too.
    expect(() => defineCommand({ description: "List", output, execution: write, run })).toThrow(
      "defineCommand() expected a paginated collection() only on a read command",
    );
  });

  test("takes an unpaged Collection on a write command", () => {
    expect(() =>
      defineCommand({ description: "Import", output: collection(Issue), execution: write, run }),
    ).not.toThrow();
  });
});
