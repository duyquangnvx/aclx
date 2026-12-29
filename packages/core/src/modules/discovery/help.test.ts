import { join } from "node:path";

import * as fc from "fast-check";
import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";

import { collection, defineCli, defineCommand, page, t } from "../../index.ts";
import { testCli } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { broken, cli, loaded } from "./tests/help/cli.ts";

const FULL = join(import.meta.dirname, "tests", "packages", "full");
const BARE = join(import.meta.dirname, "tests", "packages", "bare");

beforeEach(() => {
  loaded.length = 0;
});

async function help(argv: readonly string[]): Promise<string> {
  const result = await testCli(cli, { packageRoot: FULL }).run(argv);
  expect(result).toMatchObject({ exitCode: 0, stderr: "", envelope: null });
  return result.stdout;
}

const FRAMEWORK_FLAGS = `Framework flags:
  --help, -h               Describe the CLI, a group or a command
  --schema                 Describe it as JSON Schemas in an Envelope
  --context                Report the CLI's version, docs, changelog and the variables it reads
  --version                Print the version
  --input <path|->         Read the Input document from a file or stdin
  --timeout <duration>     Stop the Run after a time such as 500ms, 30s, 2m or 1h
  --yes                    Confirm a command that asks for it
  --dry-run                Preview what a command with a plan would do
  --idempotency-key <key>  Give a keyed command its Idempotency key
  --value <path>           Print one scalar of data bare
  --output <path|->        Write a Resource result or a Collection to a file, or to stdout with -
  --fields <names>         Pick a Collection's item fields, joined by commas
  --limit <n>              Set a paginated Collection's page size
  --cursor <cursor>        Continue a paginated Collection from a page's nextCursor
  --all                    Fetch every page of a paginated Collection
  --format json            Choose the output format; json is the only one
  --verbose                Print warnings on stderr when no Envelope is printed
  --debug                  Add an unexpected error's stack on stderr
`;

describe("root --help", () => {
  test("lists the root commands with Effect tags, then the Framework flags, loading only root leaves", async () => {
    const text = await help(["--help"]);

    expect(text).toBe(`fixture: Track issues from the shell

Commands:
  issue                  Work with issues
  purge   [destructive]  Delete every closed issue
  report  [read]         Write a report
  status  [read]         Show the status
  self                   The framework's own commands

Run fixture <command> --help for details.

${FRAMEWORK_FLAGS}`);
    expect(loaded).toEqual(["purge", "report", "status"]);
  });

  test("names only the binary when package.json has no description", async () => {
    const result = await testCli(cli, { packageRoot: BARE }).run(["-h"]);

    expect(result.stdout.split("\n")[0]).toBe("fixture");
  });
});

describe("group --help", () => {
  test("lists its children, without Framework flags, loading no grandchild", async () => {
    const text = await help(["issue", "--help"]);

    expect(text).toBe(`Work with issues

Commands:
  close  [write]  Close an issue
  list   [read]   List issues
  label           Manage labels

Run fixture issue <command> --help for details.
`);
    expect(loaded).toEqual(["close", "list"]);
  });
});

describe("self --help", () => {
  test("lists self update-check, which every CLI has", async () => {
    expect(await help(["self", "--help"])).toContain(
      "update-check  [read]  Say whether a newer version is out, and which commands install it\n",
    );
  });

  test("describes the framework's own group like any other", async () => {
    expect(await help(["self", "skills", "--help"]))
      .toBe(`Install this CLI's skills into every agent harness

Commands:
  install    [destructive]  Install the CLI's skills into every harness directory
  status     [read]         Show each skill's state in every harness directory
  uninstall  [destructive]  Remove the skills this CLI installed from every harness directory

Run fixture self skills <command> --help for details.
`);
  });
});

describe("leaf --help", () => {
  test("shows usage, arguments, options, execution, returns and the contract pointer, loading only itself", async () => {
    const text = await help(["issue", "close", "42", "--bad", "--help"]);

    expect(text).toBe(`Close an issue

Usage: fixture issue close <id> [options]

Arguments:
  <id>  string; The issue to close

Options:
  -r, --reason <done|duplicate>  Why it is closed; default: "done"
  --count <integer>              from 1 to 10
  --force                        --no-force to turn off
  --labels <string>...           repeat for more
  --note <string>                or --note-file <path|->
  --meta <json>                  JSON text

Execution: write, idempotency natural, requires --yes for some inputs, supports --dry-run

Returns (paths for --value):
  id        string
  closed    boolean
  by.name   string
  by.email  string or null
  tags      array; not for --value

Full contract: fixture issue close --schema
`);
    expect(loaded).toEqual(["close"]);
  });

  test("marks required options, array positionals and keyed confirmation", async () => {
    expect(await help(["issue", "label", "add", "--help"])).toBe(`Add a label

Usage: fixture issue label add <name> <issues>...

Arguments:
  <name>       string
  <issues>...  string

Execution: write, idempotency none

Returns (paths for --value):
  (the whole of data)  null; not for --value

Full contract: fixture issue label add --schema
`);
    expect(await help(["purge", "-h"])).toBe(`Delete every closed issue

Usage: fixture purge

Execution: destructive, idempotency keyed (--idempotency-key <key>), requires --yes

Returns (paths for --value):
  deleted  number

Full contract: fixture purge --schema
`);
  });

  test("lists a Resource result's File reference fields", async () => {
    const text = await help(["report", "--help"]);

    expect(text).toContain(`Options:
  --title <string>
  --logo <path|->   A logo

Execution: read

Returns (paths for --value):
  report.path       string
  report.mimeType   string
  report.size       number
  preview.path      string
  preview.mimeType  image/png|image/jpeg|image/gif|image/webp
  preview.size      number
  preview.width     number
  preview.height    number
`);
  });
});

type Output = { readonly schema: z.ZodType; readonly value: unknown };

const { output, fields } = fc.letrec<{ readonly output: Output; readonly fields: Output }>(
  (tie) => ({
    output: fc.oneof(
      { maxDepth: 4, withCrossShrink: true },
      fc.constantFrom<Output>(
        { schema: z.string(), value: "text" },
        { schema: z.email(), value: "ada@example.com" },
        { schema: z.number(), value: 7 },
        { schema: z.enum(["open", "closed"]), value: "open" },
        { schema: z.null(), value: null },
        { schema: z.unknown(), value: { any: "thing" } },
        { schema: z.record(z.string(), z.number()), value: { count: 1 } },
        { schema: z.tuple([z.string()]), value: ["one"] },
      ),
      tie("output").map(({ schema, value }) => ({ schema: z.array(schema), value: [value] })),
      tie("output").map(({ schema, value }) => ({ schema: schema.nullable(), value })),
      fc.tuple(tie("output"), tie("output")).map(([first, second]) => ({
        schema: z.union([first.schema, second.schema]),
        value: first.value,
      })),
      tie("fields"),
    ),
    fields: fc
      .dictionary(fc.constantFrom("id", "owner", "tags", "dotted.key"), tie("output"), {
        minKeys: 1,
      })
      .map((entries) => ({
        schema: z.object(
          Object.fromEntries(Object.entries(entries).map(([key, { schema }]) => [key, schema])),
        ),
        value: Object.fromEntries(Object.entries(entries).map(([key, { value }]) => [key, value])),
      })),
  }),
);

const outputs = fc.oneof({ weight: 4, arbitrary: fields }, { weight: 1, arbitrary: output });

function listedPaths(text: string): readonly { readonly path: string; readonly marked: boolean }[] {
  const [, returns = ""] = text.split("Returns (paths for --value):\n");
  const [rows = ""] = returns.split("\n\n");
  return rows.split("\n").map((row) => {
    const [label = "", type = ""] = row.trim().split(/ {2,}/u);
    return {
      path: label === "(the whole of data)" ? "" : label,
      marked: type.endsWith("; not for --value"),
    };
  });
}

describe("the paths leaf --help lists", () => {
  test("keep every returned field and mark the ones --value refuses", async () => {
    const show = defineCommand({
      input: {},
      description: "Show a transcript",
      output: z.object({
        id: z.string(),
        script: z.union([z.string(), t.file()]),
        tags: z.union([z.string(), z.array(z.string())]),
        lines: z.array(z.string()),
        extra: z.record(z.string(), z.string()),
        raw: z.unknown(),
      }),
      execution: { effect: "read" },
      run: () => ({ id: "1", script: "Hi", tags: "a", lines: [], extra: {}, raw: null }),
    });
    const transcripts = defineCli({
      name: "fixture",
      commands: { show: async () => ({ input: show.input, default: show }) },
    });

    expect((await testCli(transcripts).run(["show", "--help"])).stdout)
      .toContain(`Returns (paths for --value):
  id               string
  script           string; not for --value
  script.path      string
  script.mimeType  string
  script.size      number
  tags             string or array; not for --value
  lines            array; not for --value
  extra            object; not for --value
  raw              unknown; not for --value

`);
  });

  test("print with --value when unmarked and are refused by it when marked", async () => {
    await fc.assert(
      fc.asyncProperty(outputs, async ({ schema, value }) => {
        const command: LoadedCommand = {
          description: "Show it",
          output: schema,
          execution: { effect: "read" },
          errors: [],
          run: () => value,
        };
        const show = testCli(
          defineCli({
            name: "fixture",
            commands: { show: async () => ({ input: command.input, default: command }) },
          }),
        );
        const listed = listedPaths((await show.run(["show", "--help"])).stdout);
        expect(listed).not.toEqual([]);

        for (const { path, marked } of listed) {
          const result = await show.run(["show", `--value=${path}`]);
          const code = result.envelope?.ok === false ? result.envelope.error.code : null;
          expect({ path, exitCode: result.exitCode, code }).toEqual(
            marked
              ? { path, exitCode: 2, code: "INVALID_INPUT" }
              : { path, exitCode: 0, code: null },
          );
        }
      }),
    );
  });
});

describe("leaf --help on a Collection", () => {
  test("lists the item fields, the default fields and the paging", async () => {
    expect(await help(["issue", "list", "--help"])).toBe(`List issues

Usage: fixture issue list

Execution: read

Returns a Collection of items (pick fields with --fields):
  id     string
  title  string

Fields by default: id
Pages: 20 items by default, at most 100 (--limit, --cursor, --all)

Full contract: fixture issue list --schema
`);
  });
});

describe("leaf --help on a Collection of nested items", () => {
  const list = defineCommand({
    input: {},
    description: "List issues",
    output: collection(
      z.object({
        id: z.string(),
        owner: z.object({ login: z.string() }),
        tags: z.array(z.string()),
      }),
    ),
    execution: { effect: "read" },
    run: () => page([{ id: "1", owner: { login: "ada" }, tags: [] }]),
  });
  const nested = testCli(
    defineCli({
      name: "fixture",
      commands: { list: async () => ({ input: list.input, default: list }) },
    }),
  );

  test("names the field to pick for a path --fields refuses", async () => {
    expect((await nested.run(["list", "--help"])).stdout)
      .toContain(`Returns a Collection of items (pick fields with --fields):
  id           string
  owner.login  string; pick owner
  tags         array

`);
  });

  test.each([
    ["id", 0],
    ["owner.login", 2],
    ["owner", 0],
    ["tags", 0],
  ])("agrees with --fields %s", async (field, exitCode) => {
    expect(await nested.run(["list", "--fields", field])).toMatchObject({ exitCode });
  });
});

describe("--help on a path", () => {
  test("that is unknown is UNKNOWN_COMMAND with no runId", async () => {
    const result = await testCli(cli, { packageRoot: FULL }).run(["issue", "clos", "--help"]);

    expect(result).toMatchObject({
      exitCode: 2,
      stdout: "",
      envelope: {
        ok: false,
        error: { code: "UNKNOWN_COMMAND", details: { candidates: ["issue close"] } },
        meta: { durationMs: 0, warnings: [] },
      },
    });
    expect(result.envelope?.meta).not.toHaveProperty("runId");
    expect(loaded).toEqual([]);
  });

  test("whose module fails to load is INTERNAL, exit 5", async () => {
    const result = await testCli(broken, { packageRoot: FULL }).run(["fails", "--help"]);

    expect(result).toMatchObject({
      exitCode: 5,
      envelope: { error: { code: "INTERNAL", message: "Unexpected error in broken fails --help" } },
    });
    expect(result.thrown).toEqual(new Error("cannot load"));
  });

  test("after -- is a plain argument", async () => {
    const result = await testCli(cli, { packageRoot: FULL }).run(["status", "--", "--help"]);

    expect(result).toMatchObject({ exitCode: 2, envelope: { error: { code: "INVALID_INPUT" } } });
  });
});
