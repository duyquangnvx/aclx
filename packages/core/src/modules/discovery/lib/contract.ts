import { readFileSync } from "node:fs";

import { z } from "zod";

import { describeBinding } from "../../binding/binding.ts";
import { SELF } from "../../command-tree/names.ts";
import { waitsForPerson } from "../../definition/auth.ts";
import type { Cli, Example, LoadedCommand } from "../../definition/define.ts";
import { frameworkCommand } from "../../definition/framework-command.ts";
import {
  CONFIGURATION_CODES,
  PROFILE_USE_CODES,
  PROXY_CODES,
  RENEWAL_CODES,
  SIGN_IN_CODES,
} from "../../definition/preparation-codes.ts";
import {
  detailsSchemaOf,
  ERROR_CODES,
  type ErrorCode,
  exitCodesOf,
  type Idempotency,
  isDeclarableCode,
  ISSUES_SCHEMA,
  type UndeclarableCode,
} from "../../envelope/catalog.ts";
import {
  inputJsonSchema,
  type JsonSchema,
  outputJsonSchema,
  VENDOR_PREFIX,
} from "../../schema/json-schema.ts";
import { collectionOf } from "../../schema/collection.ts";
import { type Confirm, confirmOf, type Entry } from "./described.ts";

type ExecutionContract = {
  readonly effect: LoadedCommand["execution"]["effect"];
  readonly idempotency: Idempotency | null;
  readonly confirm: Confirm;
  readonly dryRun: boolean;
  readonly idempotencyKeyFlag?: string;
};

type CollectionContract = {
  readonly fields: readonly string[];
  readonly defaultFields: readonly string[];
  readonly pagination: {
    readonly defaultLimit: number;
    readonly maxLimit: number;
    readonly consistency: "live" | "snapshot";
  } | null;
};

type LeafContract = {
  readonly command: string;
  readonly description: string;
  readonly input: JsonSchema;
  readonly output: {
    readonly data: JsonSchema;
    readonly plan: JsonSchema | null;
    readonly collection: CollectionContract | null;
  };
  readonly execution: ExecutionContract;
  readonly errors: readonly ErrorCode[];
  readonly examples: readonly Example[];
};

type GroupContract = {
  readonly path: string;
  readonly description: string;
  readonly commands: readonly Entry[];
};

type CodeContract = {
  readonly exitCodes: readonly number[];
  readonly details: JsonSchema | null;
  readonly issues?: JsonSchema;
};

type RootContract = {
  readonly name: string;
  readonly version: string | null;
  readonly description: string | null;
  readonly envelopeVersion: number;
  readonly commands: readonly Entry[];
  readonly errors: Readonly<Partial<Record<ErrorCode, CodeContract>>>;
};

const KEY_FLAG = "--idempotency-key";

const CORE_PACKAGE_JSON = new URL("../../../../package.json", import.meta.url);

const CorePackage = z.object({ version: z.string().regex(/^\d+\./v) });

function vendor(name: string): string {
  return `${VENDOR_PREFIX}${name}`;
}

function withBinding(command: LoadedCommand, schema: JsonSchema): JsonSchema {
  const properties = schema.properties ?? {};
  const fields = describeBinding(command.input ?? {}, command.cli);
  const bound = Object.fromEntries(
    fields.map((field) => {
      const property = properties[field.key];
      const annotations = {
        ...(field.flag === null ? {} : { [vendor("flag")]: field.flag }),
        ...(field.positional === null ? {} : { [vendor("positional")]: field.positional }),
        ...(field.alias === null ? {} : { [vendor("alias")]: field.alias }),
        ...(field.secret ? { writeOnly: true } : {}),
        ...(field.fileFlag === null ? {} : { [vendor("file-flag")]: field.fileFlag }),
      };
      return [field.key, { ...(typeof property === "object" ? property : {}), ...annotations }];
    }),
  );
  return { ...schema, properties: bound };
}

const MET_BY: {
  readonly [C in UndeclarableCode]: (execution: LoadedCommand["execution"]) => boolean;
} = {
  UNKNOWN_COMMAND: () => false,
  INVALID_INPUT: () => true,
  CONFIRMATION_REQUIRED: (execution) => confirmOf(execution) !== "never",
  OUTPUT_LIMIT_EXCEEDED: () => true,
  DEADLINE_EXCEEDED: () => true,
  CANCELLED: () => true,
  STDOUT_CLOSED: ({ effect }) => effect !== "read",
  INTERNAL: () => true,
  ARTIFACT_WRITE_FAILED: () => true,
};

function frameworkCodes({ execution }: LoadedCommand): readonly ErrorCode[] {
  return ERROR_CODES.filter((code) => !isDeclarableCode(code) && MET_BY[code](execution));
}

function signInCodes({ methods }: NonNullable<Cli["auth"]>): readonly ErrorCode[] {
  return [...SIGN_IN_CODES, ...(waitsForPerson(methods) ? RENEWAL_CODES : [])];
}

function preparationCodes(cli: Cli, path: string, command: LoadedCommand): readonly ErrorCode[] {
  if (path.split(" ", 1)[0] === SELF) {
    const { profile, sendsRequests } = frameworkCommand(path, command);
    return [
      ...(sendsRequests ? PROXY_CODES : []),
      ...(cli.settings === undefined ? [] : PROFILE_USE_CODES[profile]),
    ];
  }
  return [
    ...(cli.deps?.errors ?? []),
    ...PROXY_CODES,
    ...(cli.settings === undefined ? [] : CONFIGURATION_CODES),
    ...(cli.auth === undefined ? [] : signInCodes(cli.auth)),
  ];
}

function executionOf(command: LoadedCommand): ExecutionContract {
  const { execution } = command;
  return {
    effect: execution.effect,
    idempotency: execution.idempotency ?? null,
    confirm: confirmOf(execution),
    dryRun: command.plan !== undefined,
    ...(execution.idempotency === "keyed" ? { idempotencyKeyFlag: KEY_FLAG } : {}),
  };
}

function collectionContract(command: LoadedCommand): CollectionContract | null {
  const spec = collectionOf(command.output);
  if (spec === undefined) return null;
  return { fields: spec.keys, defaultFields: spec.fields, pagination: spec.pagination ?? null };
}

/** A leaf's `--schema` data: the Input document and `data` as JSON Schemas, its Execution, every code it may fail with and its Examples. Throws on a schema JSON Schema cannot represent. */
export function leafContract(cli: Cli, path: string, command: LoadedCommand): LeafContract {
  const codes = [
    ...command.errors,
    ...preparationCodes(cli, path, command),
    ...frameworkCodes(command),
  ];
  return {
    command: path,
    description: command.description,
    input: withBinding(command, inputJsonSchema(command.input ?? {})),
    output: {
      data: outputJsonSchema(command.output),
      plan: command.planOutput === undefined ? null : outputJsonSchema(command.planOutput),
      collection: collectionContract(command),
    },
    execution: executionOf(command),
    errors: [...new Set(codes)],
    examples: command.examples ?? [],
  };
}

/** A group's `--schema` data: an index of its children. */
export function groupContract(
  path: string,
  description: string,
  entries: readonly Entry[],
): GroupContract {
  return { path, description, commands: entries };
}

function envelopeVersion(): number {
  const { version } = CorePackage.parse(JSON.parse(readFileSync(CORE_PACKAGE_JSON, "utf8")));
  return Number(version.slice(0, version.indexOf(".")));
}

function catalogContract(): RootContract["errors"] {
  return Object.fromEntries(
    ERROR_CODES.map((code) => {
      const details = detailsSchemaOf(code);
      const entry: CodeContract = {
        exitCodes: exitCodesOf(code),
        details: details === null ? null : outputJsonSchema(details),
        ...(code === "INVALID_INPUT" ? { issues: outputJsonSchema(ISSUES_SCHEMA) } : {}),
      };
      return [code, entry];
    }),
  );
}

type Root = {
  readonly name: string;
  readonly version: string | null;
  readonly description: string | null;
  readonly entries: readonly Entry[];
};

/** The root's `--schema` data: the index of its commands, the Envelope version and every catalog code's exit codes and `details` shape. */
export function rootContract(root: Root): RootContract {
  return {
    name: root.name,
    version: root.version,
    description: root.description,
    envelopeVersion: envelopeVersion(),
    commands: root.entries,
    errors: catalogContract(),
  };
}
