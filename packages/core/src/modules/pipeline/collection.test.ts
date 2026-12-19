import { describe, expect, test } from "vitest";
import { z } from "zod";

import { collection, defineCli, page } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";

const Issue = z.object({ id: z.number(), title: z.string(), state: z.enum(["open", "closed"]) });

const issues = [
  { id: 1, title: "First", state: "open" },
  { id: 2, title: "Second", state: "closed" },
] as const;

type Args = Parameters<LoadedCommand["run"]>[0];

function listing(output: z.ZodType, run: (args: Args) => unknown): LoadedCommand {
  return { description: "List issues", output, execution: { effect: "read" }, errors: [], run };
}

async function list(command: LoadedCommand, argv: readonly string[] = []) {
  const cli = defineCli({
    name: "fixture",
    commands: { list: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli).run(["list", ...argv]);
}

describe("an unpaged Collection", () => {
  test("puts the items in data and their count, the end and the fields in meta", async () => {
    const result = await list(listing(collection(Issue), () => page(issues)));

    expect(result.envelope).toEqual({
      ok: true,
      data: issues,
      meta: {
        runId: RUN_ID,
        durationMs: 0,
        warnings: [],
        count: 2,
        nextCursor: null,
        fields: ["id", "title", "state"],
      },
    });
    expect(result.exitCode).toBe(0);
  });

  test("is INTERNAL when the handler returns a plain array instead of a page", async () => {
    const result = await list(listing(collection(Issue), () => issues));

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(result.thrown).toBeInstanceOf(TypeError);
  });

  test("is INTERNAL when a page of an unpaged Collection gives a next cursor", async () => {
    const result = await list(listing(collection(Issue), () => page(issues, { nextCursor: "2" })));

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
  });

  test("passes the total through to meta when the handler gives it", async () => {
    const result = await list(listing(collection(Issue), () => page(issues, { total: 2 })));

    expect(result.envelope?.meta).toMatchObject({ count: 2, nextCursor: null, total: 2 });
  });

  test("takes no pagination flags", async () => {
    const result = await list(
      listing(collection(Issue), () => page(issues)),
      ["--limit", "1", "--all"],
    );

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        issues: [
          {
            kind: "not_applicable",
            message:
              "--limit does not apply to this command: its output is not a paginated Collection",
          },
          {
            kind: "not_applicable",
            message:
              "--all does not apply to this command: its output is not a paginated Collection",
          },
        ],
      },
    });
  });
});

describe("--fields", () => {
  test("keeps only the named top-level keys and echoes them in meta.fields", async () => {
    const result = await list(
      listing(collection(Issue), () => page(issues)),
      ["--fields", "title,id"],
    );

    expect(result.envelope).toMatchObject({
      ok: true,
      data: [
        { id: 1, title: "First" },
        { id: 2, title: "Second" },
      ],
      meta: { fields: ["title", "id"] },
    });
    expect(result.envelope?.ok === true && result.envelope.data).toEqual([
      { id: 1, title: "First" },
      { id: 2, title: "Second" },
    ]);
  });

  test("hands the applied fields to the handler", async () => {
    let seen: unknown;
    const command = listing(collection(Issue), (args) => {
      seen = args;
      return page(issues);
    });
    await list(command, ["--fields=state"]);

    expect(seen).toMatchObject({ fields: ["state"] });
    expect(seen).not.toHaveProperty("paging");
  });

  test("defaults to fields.default", async () => {
    const output = collection(Issue, { fields: { default: ["id"] } });
    const result = await list(listing(output, () => page(issues)));

    expect(result.envelope).toMatchObject({
      data: [{ id: 1 }, { id: 2 }],
      meta: { fields: ["id"] },
    });
  });

  test("rejects an unknown name before the handler, with a suggestion and the names it takes", async () => {
    let calls = 0;
    const command = listing(collection(Issue), () => {
      calls += 1;
      return page(issues);
    });
    const result = await list(command, ["--fields", "id,titel"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        issues: [
          {
            path: [],
            kind: "invalid",
            message:
              "--fields: unknown field 'titel'; did you mean 'title'? Available: id, title, state",
          },
        ],
      },
    });
    expect(result.exitCode).toBe(2);
    expect(calls).toBe(0);
  });

  test("lists the names it takes when no name is close", async () => {
    const result = await list(
      listing(collection(Issue), () => page(issues)),
      ["--fields", "assignee"],
    );

    expect(result.envelope).toMatchObject({
      error: {
        issues: [{ message: "--fields: unknown field 'assignee'. Available: id, title, state" }],
      },
    });
  });

  test("rejects an empty name", async () => {
    const result = await list(
      listing(collection(Issue), () => page(issues)),
      ["--fields", "id,"],
    );

    expect(result.envelope).toMatchObject({
      error: {
        code: "INVALID_INPUT",
        issues: [{ kind: "invalid", message: "--fields: expected field names separated by ','" }],
      },
    });
  });

  test("validates each projected item, so a bad kept field is INTERNAL", async () => {
    const command = listing(collection(Issue), () => page([{ id: "one", title: "First" }]));

    expect((await list(command, ["--fields", "title"])).envelope).toMatchObject({ ok: true });
    expect((await list(command, ["--fields", "id"])).envelope).toMatchObject({
      ok: false,
      error: { code: "INTERNAL" },
    });
  });

  test("does not apply to an output that is not a Collection", async () => {
    const command = listing(Issue, () => issues[0]);

    expect((await list(command, ["--fields", "id"])).envelope).toMatchObject({
      error: {
        issues: [
          {
            kind: "not_applicable",
            message: "--fields does not apply to this command: its output is not a Collection",
          },
        ],
      },
    });
  });
});

describe("--value", () => {
  test("does not apply to a Collection", async () => {
    const result = await list(
      listing(collection(Issue), () => page(issues)),
      ["--value", "id"],
    );

    expect(result.envelope).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        issues: [
          {
            path: [],
            kind: "not_applicable",
            message: "--value does not apply to this command: its output is a Collection",
          },
        ],
      },
    });
  });
});

const numbered = Array.from({ length: 5 }, (_, index) => ({
  id: index + 1,
  title: `Issue ${String(index + 1)}`,
  state: "open",
}));

const paged = collection(Issue, { pagination: { defaultLimit: 2, maxLimit: 3 } });

type Paging = { readonly limit: number; readonly cursor: string | undefined };

function pagingOf(args: Args): Paging {
  const { paging } = z
    .object({ paging: z.object({ limit: z.number(), cursor: z.string().optional() }) })
    .parse(args);
  return { limit: paging.limit, cursor: paging.cursor };
}

function pages(seen: Paging[] = []): LoadedCommand {
  return listing(paged, (args) => {
    const { limit, cursor } = pagingOf(args);
    seen.push({ limit, cursor });
    const start = cursor === undefined ? 0 : Number(cursor);
    const end = start + limit;
    const nextCursor = end < numbered.length ? String(end) : null;
    return page(numbered.slice(start, end), { nextCursor, total: numbered.length });
  });
}

describe("a paginated Collection", () => {
  test("gives the handler the default limit and no cursor, and returns the next cursor", async () => {
    const seen: Paging[] = [];
    const result = await list(pages(seen));

    expect(seen).toEqual([{ limit: 2, cursor: undefined }]);
    expect(result.envelope).toMatchObject({
      ok: true,
      data: numbered.slice(0, 2),
      meta: { count: 2, nextCursor: "2", total: 5 },
    });
  });

  test("reads the page that --cursor and --limit name, and ends with a null cursor", async () => {
    const seen: Paging[] = [];
    const result = await list(pages(seen), ["--cursor", "3", "--limit=3"]);

    expect(seen).toEqual([{ limit: 3, cursor: "3" }]);
    expect(result.envelope).toMatchObject({
      data: numbered.slice(3),
      meta: { count: 2, nextCursor: null },
    });
  });

  test.each([["4"], ["0"], ["two"], ["1.5"], ["-1"]])(
    "rejects --limit %s before the handler, never clamping it",
    async (limit) => {
      const seen: Paging[] = [];
      const result = await list(pages(seen), ["--limit", limit]);

      expect(result.envelope).toMatchObject({
        ok: false,
        error: {
          code: "INVALID_INPUT",
          issues: [
            {
              path: [],
              kind: "invalid",
              message: `--limit: expected a whole number from 1 to 3, got '${limit}'`,
            },
          ],
        },
      });
      expect(seen).toEqual([]);
    },
  );

  test("is INTERNAL when the handler returns more items than the limit", async () => {
    const command = listing(paged, () => page(numbered.slice(0, 3)));
    const result = await list(command);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "INTERNAL", outcome: "not_applied" },
    });
  });
});

describe("--all", () => {
  test("calls the handler page after page until the cursor is null", async () => {
    const seen: Paging[] = [];
    const result = await list(pages(seen), ["--all", "--fields", "id"]);

    expect(seen).toEqual([
      { limit: 2, cursor: undefined },
      { limit: 2, cursor: "2" },
      { limit: 2, cursor: "4" },
    ]);
    expect(result.envelope).toMatchObject({
      ok: true,
      data: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }],
      meta: { count: 5, nextCursor: null, total: 5, fields: ["id"] },
    });
  });

  test("starts at --cursor with --limit as the page size", async () => {
    const seen: Paging[] = [];
    const result = await list(pages(seen), ["--all", "--cursor", "1", "--limit", "3"]);

    expect(seen).toEqual([
      { limit: 3, cursor: "1" },
      { limit: 3, cursor: "4" },
    ]);
    expect(result.envelope).toMatchObject({ meta: { count: 4, nextCursor: null } });
  });

  test("is INTERNAL when the handler returns a cursor it returned before", async () => {
    const command = listing(paged, (args) => {
      const { cursor } = pagingOf(args);
      return page([], { nextCursor: cursor === "b" ? "a" : "b" });
    });
    const result = await list(command, ["--all"]);

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(String(result.thrown)).toContain("the cursor 'b' a second time");
  });

  test("is INTERNAL when the handler returns the starting cursor", async () => {
    const command = listing(paged, () => page([], { nextCursor: "start" }));
    const result = await list(command, ["--all", "--cursor", "start"]);

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
  });
});

describe("a Collection on a write command", () => {
  test("hands the applied fields to plan as well as run", async () => {
    const seen: unknown[] = [];
    const command: LoadedCommand = {
      description: "Import issues",
      output: collection(Issue),
      execution: { effect: "write", idempotency: "natural" },
      errors: [],
      planOutput: z.null(),
      plan: (args) => {
        seen.push(args);
        return null;
      },
      run: (args) => {
        seen.push(args);
        return page(issues);
      },
    };
    const result = await list(command, ["--fields", "id"]);

    expect(result.envelope).toMatchObject({ ok: true, data: [{ id: 1 }, { id: 2 }] });
    expect(seen).toMatchObject([{ fields: ["id"] }, { fields: ["id"], plan: null }]);
  });
});
