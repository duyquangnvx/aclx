import {
  bashLine,
  describeBinding,
  type FieldBinding,
  renderExample,
} from "../../binding/binding.ts";
import type { ReservedName } from "../../binding/reserved.ts";
import type { LoadedCommand } from "../../definition/define.ts";
import { inputJsonSchema, type JsonSchema, VENDOR_PREFIX } from "../../schema/json-schema.ts";
import { collectionOf } from "../../schema/collection.ts";
import { valueLeaves } from "../../schema/value-path.ts";
import { dereferenced } from "../../schema/wire.ts";
import { confirmOf, type Entry } from "./described.ts";

const INDENT = "  ";
const GAP = "  ";
const DETAIL_SEPARATOR = "; ";
const NOT_PRINTABLE = "not for --value";
const PATH_PLACEHOLDER = "path|-";
const TYPE_VENDOR_NAME = `${VENDOR_PREFIX}type`;

type FlagRow = readonly [form: string, description: string];

const FRAMEWORK_FLAGS: { readonly [N in ReservedName]: FlagRow } = {
  help: ["--help, -h", "Describe the CLI, a group or a command"],
  schema: ["--schema", "Describe it as JSON Schemas in an Envelope"],
  context: ["--context", "Report the CLI's version, docs, changelog and the variables it reads"],
  version: ["--version", "Print the version"],
  input: ["--input <path|->", "Read the Input document from a file or stdin"],
  timeout: ["--timeout <duration>", "Stop the Run after a time such as 500ms, 30s, 2m or 1h"],
  profile: ["--profile <name>", "Use the settings of the Profile with this name"],
  yes: ["--yes", "Confirm a command that asks for it"],
  "dry-run": ["--dry-run", "Preview what a command with a plan would do"],
  "idempotency-key": ["--idempotency-key <key>", "Give a keyed command its Idempotency key"],
  value: ["--value <path>", "Print one scalar of data bare"],
  output: [
    "--output <path|->",
    "Write a Resource result or a Collection to a file, or to stdout with -",
  ],
  fields: ["--fields <names>", "Pick a Collection's item fields, joined by commas"],
  limit: ["--limit <n>", "Set a paginated Collection's page size"],
  cursor: ["--cursor <cursor>", "Continue a paginated Collection from a page's nextCursor"],
  all: ["--all", "Fetch every page of a paginated Collection"],
  format: ["--format json", "Choose the output format; json is the only one"],
  verbose: ["--verbose", "Print warnings on stderr when no Envelope is printed"],
  debug: ["--debug", "Add an unexpected error's stack on stderr"],
};

function frameworkFlags(hasProfiles: boolean): readonly FlagRow[] {
  return Object.entries(FRAMEWORK_FLAGS)
    .filter(([name]) => hasProfiles || name !== "profile")
    .map(([, row]) => row);
}

function columns(rows: readonly (readonly string[])[]): string {
  const widths = rows.reduce<readonly number[]>(
    (acc, row) => row.map((cell, index) => Math.max(acc[index] ?? 0, cell.length)),
    [],
  );
  return rows
    .map((row) => {
      const cells = row.map((cell, index) =>
        index === row.length - 1 ? cell : cell.padEnd(widths[index] ?? 0),
      );
      return `${INDENT}${cells.join(GAP)}`.trimEnd();
    })
    .join("\n");
}

function section(title: string, lines: string): string {
  return `${title}\n${lines}\n`;
}

function commandsSection(entries: readonly Entry[]): string {
  const tagged = entries.some((entry) => entry.kind === "command");
  const rows = entries.map((entry) => {
    const tag = entry.kind === "command" ? `[${entry.effect}]` : "";
    return tagged ? [entry.name, tag, entry.description] : [entry.name, entry.description];
  });
  return section("Commands:", columns(rows));
}

function forDetails(bin: string, path: string): string {
  return `Run ${[bin, path, "<command>"].filter((word) => word !== "").join(" ")} --help for details.\n`;
}

/** The root's `--help`: its description, its commands with Effect tags, and the Framework flags, `--profile` only when the CLI has Profiles. */
export function rootHelp(
  bin: string,
  description: string | null,
  entries: readonly Entry[],
  hasProfiles: boolean,
): string {
  const title = description === null ? bin : `${bin}: ${description}`;
  return [
    `${title}\n`,
    commandsSection(entries),
    forDetails(bin, ""),
    section("Framework flags:", columns(frameworkFlags(hasProfiles))),
  ].join("\n");
}

/** A group's `--help`: its description and its commands with Effect tags. */
export function groupHelp(
  bin: string,
  path: string,
  description: string,
  entries: readonly Entry[],
): string {
  return [`${description}\n`, commandsSection(entries), forDetails(bin, path)].join("\n");
}

type Property = Exclude<NonNullable<JsonSchema["properties"]>[string], boolean>;

type Declared = {
  readonly field: FieldBinding;
  readonly schema: Property;
  readonly value: Property;
};

function nonNull(property: Property, root: JsonSchema): Property {
  const schema = dereferenced(property, root);
  if (typeof schema === "boolean") return {};
  const { anyOf, ...rest } = schema;
  const branches = (anyOf ?? []).filter(
    (branch): branch is Property => typeof branch === "object" && branch.type !== "null",
  );
  const [only] = branches;
  return branches.length === 1 && only !== undefined ? { ...nonNull(only, root), ...rest } : schema;
}

function itemsOf({ items }: Property): Property {
  return typeof items === "object" && !Array.isArray(items) ? items : {};
}

function declaredFields(command: LoadedCommand): readonly Declared[] {
  const input = command.input ?? {};
  const root = inputJsonSchema(input);
  return describeBinding(input, command.cli).map((field) => {
    const property = root.properties?.[field.key];
    const schema = typeof property === "object" ? nonNull(property, root) : {};
    const value = field.wire.kind === "array" ? nonNull(itemsOf(schema), root) : schema;
    return { field, schema, value };
  });
}

function typeName({ field: { wire }, value }: Declared): string {
  if (wire.kind === "json") return "json";
  if (value[TYPE_VENDOR_NAME] !== undefined) return PATH_PLACEHOLDER;
  if (Array.isArray(value.enum)) return value.enum.map(String).join("|");
  return typeof value.type === "string" ? value.type : wire.scalar;
}

function range(schema: Property): string | null {
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum } = schema;
  if (minimum !== undefined && maximum !== undefined) return `from ${minimum} to ${maximum}`;
  const parts = [
    minimum === undefined ? null : `at least ${minimum}`,
    typeof exclusiveMinimum === "number" ? `above ${exclusiveMinimum}` : null,
    maximum === undefined ? null : `at most ${maximum}`,
    typeof exclusiveMaximum === "number" ? `below ${exclusiveMaximum}` : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(" and ");
}

function details(declared: Declared): string {
  const { field, schema, value } = declared;
  const { wire } = field;
  const parts = [
    field.positional === null ? null : typeName(declared),
    schema.description ?? null,
    field.positional === null && field.required ? "required" : null,
    range(value),
    schema.default === undefined ? null : `default: ${JSON.stringify(schema.default)}`,
    field.flag !== null && wire.kind === "scalar" && wire.scalar === "boolean"
      ? `${field.flag.replace("--", "--no-")} to turn off`
      : null,
    field.flag !== null && wire.kind === "array" ? "repeat for more" : null,
    field.fileFlag === null || field.secret ? null : `or ${field.fileFlag} <${PATH_PLACEHOLDER}>`,
    field.flag !== null && wire.kind === "json" ? "JSON text" : null,
  ];
  return parts.filter((part) => part !== null).join(DETAIL_SEPARATOR);
}

function optionForm(declared: Declared): string {
  const { field } = declared;
  const { wire } = field;
  if (field.secret) return `${field.fileFlag} <${PATH_PLACEHOLDER}>`;
  const alias = field.alias === null ? "" : `${field.alias}, `;
  if (wire.kind === "scalar" && wire.scalar === "boolean") return `${alias}${field.flag}`;
  const repeated = wire.kind === "array" ? "..." : "";
  return `${alias}${field.flag} <${typeName(declared)}>${repeated}`;
}

function argumentForm({ field }: Declared): string {
  const repeated = field.wire.kind === "array" ? "..." : "";
  return field.required ? `<${field.key}>${repeated}` : `[${field.key}]${repeated}`;
}

function executionLine(command: LoadedCommand): string {
  const { execution } = command;
  const confirm = confirmOf(execution);
  const parts = [
    execution.effect,
    execution.idempotency === undefined
      ? null
      : `idempotency ${execution.idempotency}${execution.idempotency === "keyed" ? " (--idempotency-key <key>)" : ""}`,
    confirm === "always" ? "requires --yes" : null,
    confirm === "conditional" ? "requires --yes for some inputs" : null,
    command.plan === undefined ? null : "supports --dry-run",
  ];
  return `Execution: ${parts.filter((part) => part !== null).join(", ")}\n`;
}

function examplesSection(bin: string, path: string, command: LoadedCommand): string | null {
  const { examples = [] } = command;
  if (examples.length === 0) return null;
  const words = [bin, ...path.split(" ")];
  const blocks = examples.map((example) => {
    const rendered = renderExample(command.input ?? {}, command.cli, words, example.input);
    return `${INDENT}# ${example.description}\n${INDENT}${bashLine(rendered)}`;
  });
  return section("Examples:", blocks.join("\n\n"));
}

function collectionSection(command: LoadedCommand): string | null {
  const spec = collectionOf(command.output);
  if (spec === undefined) return null;
  const rows = valueLeaves(spec.item).map(({ path, type }) => {
    const [field = ""] = path;
    const name = path.join(".");
    return [name, spec.keys.includes(name) ? type : `${type}${DETAIL_SEPARATOR}pick ${field}`];
  });
  const { pagination } = spec;
  const paging =
    pagination === undefined
      ? ""
      : `Pages: ${pagination.defaultLimit} items by default, at most ${pagination.maxLimit} (--limit, --cursor, --all)\n`;
  return [
    section("Returns a Collection of items (pick fields with --fields):", columns(rows)),
    `Fields by default: ${spec.fields.join(", ")}\n${paging}`,
  ].join("\n");
}

function returnsSection(command: LoadedCommand): string {
  const listed = collectionSection(command);
  if (listed !== null) return listed;
  const rows = valueLeaves(command.output).map((leaf) => [
    leaf.path.length === 0 ? "(the whole of data)" : leaf.path.join("."),
    leaf.printable ? leaf.type : `${leaf.type}${DETAIL_SEPARATOR}${NOT_PRINTABLE}`,
  ]);
  return section("Returns (paths for --value):", columns(rows));
}

/** A leaf's `--help`: usage, arguments, options, Execution, Examples, the paths of what it returns and where the full contract is. */
export function leafHelp(bin: string, path: string, command: LoadedCommand): string {
  const fields = declaredFields(command);
  const positionals = fields
    .filter(({ field }) => field.positional !== null)
    .toSorted((a, b) => (a.field.positional ?? 0) - (b.field.positional ?? 0));
  const options = fields.filter(({ field }) => field.positional === null);
  const usage = [
    bin,
    path,
    ...positionals.map(argumentForm),
    ...(options.length === 0 ? [] : ["[options]"]),
  ].join(" ");
  const parts = [
    `${command.description}\n`,
    `Usage: ${usage}\n`,
    positionals.length === 0
      ? null
      : section(
          "Arguments:",
          columns(positionals.map((declared) => [argumentForm(declared), details(declared)])),
        ),
    options.length === 0
      ? null
      : section(
          "Options:",
          columns(options.map((declared) => [optionForm(declared), details(declared)])),
        ),
    executionLine(command),
    examplesSection(bin, path, command),
    returnsSection(command),
    `Full contract: ${bin} ${path} --schema\n`,
  ];
  return parts.filter((part) => part !== null).join("\n");
}
