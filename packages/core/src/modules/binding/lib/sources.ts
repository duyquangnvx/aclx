import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { z } from "zod";

import type { InputIssue } from "../../envelope/catalog.ts";
import { INPUT_FLAG } from "./framework.ts";
import { type BindingPlan, displayName, type Field, fileFlagOf } from "./plan.ts";
import { type Read, STDIN, type Tokens } from "./tokenize.ts";

export type InputIo = {
  readonly cwd: string;
  readonly stdin: { bytes(): Promise<Uint8Array<ArrayBuffer>> };
};

export type Sourced =
  | {
      readonly complete: true;
      readonly document: Readonly<Record<string, unknown>>;
      readonly issues: readonly InputIssue[];
    }
  | { readonly complete: false; readonly issues: readonly InputIssue[] };

const DocumentSchema = z.record(z.string(), z.unknown());

const LINE_ENDING_AT_THE_END = /\r?\n$/v;

type Text =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly issue: InputIssue };

export function formOf(read: Read): string {
  switch (read.kind) {
    case "document":
      return INPUT_FLAG;
    case "file":
      return fileFlagOf(read.field);
    case "resource":
      return displayName(read.field);
  }
}

function pathOf(read: Read): string[] {
  return read.kind === "document" ? [] : [read.field.key];
}

async function textOf(read: Read, io: InputIo): Promise<Text> {
  if (read.from === STDIN) {
    const decoder = new TextDecoder("utf-8", { ignoreBOM: read.kind === "file" });
    return { ok: true, text: decoder.decode(await io.stdin.bytes()) };
  }
  const absolute = resolve(io.cwd, read.from);
  try {
    return { ok: true, text: await readFile(absolute, "utf8") };
  } catch (error) {
    const cause = error instanceof Error && "code" in error ? String(error.code) : String(error);
    return {
      ok: false,
      issue: {
        path: pathOf(read),
        kind: "unresolvable",
        message: `${formOf(read)}: Expected a readable file at ${absolute} (${cause})`,
      },
    };
  }
}

function readConflict(reads: readonly Read[]): InputIssue | null {
  if (reads.filter((read) => read.kind === "document").length > 1) {
    return {
      path: [],
      kind: "source_conflict",
      message: `${INPUT_FLAG} is given more than once; it takes a single Input document`,
    };
  }
  const claimants = reads.filter((read) => read.from === STDIN).map(formOf);
  if (claimants.length < 2) return null;
  return {
    path: [],
    kind: "source_conflict",
    message: `Only one argument may read stdin ('-'), got ${claimants.join(" and ")}`,
  };
}

const DETAIL_LEFT_OUT = "; the parser's own message is left out because it may quote a secret";

function parseDocument(
  text: string,
  mayHoldSecret: boolean,
): { readonly document: Record<string, unknown> } | InputIssue {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const why = mayHoldSecret ? DETAIL_LEFT_OUT : `: ${detail}`;
    return { path: [], kind: "invalid", message: `${INPUT_FLAG}: Expected JSON text${why}` };
  }
  const parsed = DocumentSchema.safeParse(value);
  if (parsed.success) return { document: parsed.data };
  const got = Array.isArray(value) ? "an array" : value === null ? "null" : typeof value;
  return {
    path: [],
    kind: "invalid",
    message: `${INPUT_FLAG}: Expected a JSON object, got ${got}`,
  };
}

function mergeDocument(
  document: Readonly<Record<string, unknown>>,
  keys: ReadonlySet<string>,
  named: ReadonlyMap<string, string>,
): { readonly merged: Record<string, unknown>; readonly issues: InputIssue[] } {
  const issues: InputIssue[] = [];
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(document)) {
    const form = named.get(key);
    if (!keys.has(key)) {
      issues.push({
        path: [key],
        kind: "invalid",
        message: `${INPUT_FLAG}: Unknown field '${key}'`,
      });
    } else if (form === undefined) {
      merged[key] = value;
    } else {
      issues.push({
        path: [key],
        kind: "source_conflict",
        message: `${INPUT_FLAG} and ${form} both give '${key}'; give one`,
      });
    }
  }
  return { merged, issues };
}

function fieldText(field: Field, text: string): string {
  return field.secret ? text.replace(LINE_ENDING_AT_THE_END, "") : text;
}

/** Reads every file and stdin the argv names and merges them with it; nothing is read when two arguments claim one Input document or stdin. */
export async function readSources(
  tokens: Tokens,
  { fields, hasSecret }: BindingPlan,
  io: InputIo,
): Promise<Sourced> {
  const conflict = readConflict(tokens.reads);
  if (conflict !== null) return { complete: false, issues: [conflict] };
  const keys = new Set(fields.map((field) => field.key));
  const issues: InputIssue[] = [];
  const document: Record<string, unknown> = { ...tokens.document };
  let complete = true;
  for (const read of tokens.reads) {
    if (read.kind === "resource") continue;
    const text = await textOf(read, io);
    if (!text.ok) {
      issues.push(text.issue);
      if (read.kind === "document") complete = false;
    } else if (read.kind === "file") {
      document[read.field.key] = fieldText(read.field, text.text);
    } else {
      const parsed = parseDocument(text.text, hasSecret);
      if ("document" in parsed) {
        const { merged, issues: mergeIssues } = mergeDocument(parsed.document, keys, tokens.named);
        Object.assign(document, merged);
        issues.push(...mergeIssues);
      } else {
        issues.push(parsed);
        complete = false;
      }
    }
  }
  return complete ? { complete, document, issues } : { complete, issues };
}
