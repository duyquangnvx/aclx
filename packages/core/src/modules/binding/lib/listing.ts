import { didYouMean } from "../../command-tree/did-you-mean.ts";
import type { InputIssue } from "../../envelope/catalog.ts";
import type { CollectionSpec } from "../../schema/collection.ts";
import type { ListingFlags } from "./framework.ts";

/** What a caller asked of a Collection: the fields to keep and, when it is paginated, the page window. */
export type Listing = {
  readonly fields: readonly string[];
  readonly paging:
    | { readonly limit: number; readonly cursor: string | undefined; readonly all: boolean }
    | undefined;
};

type Chosen =
  | { readonly ok: true; readonly listing: Listing }
  | { readonly ok: false; readonly issues: readonly InputIssue[] };

const FIELD_SEPARATOR = ",";
const WHOLE_NUMBER = /^[0-9]+$/u;

function issue(message: string): InputIssue {
  return { path: [], kind: "invalid", message };
}

function unknownField(name: string, keys: readonly string[]): InputIssue {
  const [suggestion] = didYouMean(name, keys);
  const suggested = suggestion === undefined ? "." : `; did you mean '${suggestion}'?`;
  return issue(`--fields: unknown field '${name}'${suggested} Available: ${keys.join(", ")}`);
}

function fieldsOf(text: string | undefined, spec: CollectionSpec) {
  if (text === undefined) return { fields: spec.fields, issues: [] };
  const names = text.split(FIELD_SEPARATOR);
  if (names.includes("")) {
    return { fields: [], issues: [issue("--fields: expected field names separated by ','")] };
  }
  const fields = [...new Set(names)];
  const issues = fields
    .filter((name) => !spec.keys.includes(name))
    .map((name) => unknownField(name, spec.keys));
  return { fields, issues };
}

function limitOf(text: string | undefined, maxLimit: number, defaultLimit: number) {
  if (text === undefined) return { limit: defaultLimit, issues: [] };
  const limit = WHOLE_NUMBER.test(text) ? Number(text) : Number.NaN;
  if (!(Number.isSafeInteger(limit) && limit > 0 && limit <= maxLimit)) {
    const message = `--limit: expected a whole number from 1 to ${String(maxLimit)}, got '${text}'`;
    return { limit, issues: [issue(message)] };
  }
  return { limit, issues: [] };
}

/** Checks `--fields`, `--limit`, `--cursor` and `--all` against a Collection before the handler runs. */
export function chooseListing(flags: ListingFlags, all: boolean, spec: CollectionSpec): Chosen {
  const { fields, issues: fieldIssues } = fieldsOf(flags.fields, spec);
  const { pagination } = spec;
  if (pagination === undefined) {
    return fieldIssues.length > 0
      ? { ok: false, issues: fieldIssues }
      : { ok: true, listing: { fields, paging: undefined } };
  }
  const { limit, issues: limitIssues } = limitOf(
    flags.limit,
    pagination.maxLimit,
    pagination.defaultLimit,
  );
  const issues = [...fieldIssues, ...limitIssues];
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, listing: { fields, paging: { limit, cursor: flags.cursor, all } } };
}
