import { inspect } from "node:util";

const HIDDEN = "***";
const LINE_ENDING = /\r\n|\r|\n/v;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/v;
const QUOTE = "'";

/**
 * What no output of one Run may hold: the values of its Secret fields, and the tokens, codes, verifiers and client
 * secret of a sign-in. `note` one before any code of the app sees it. `hide` replaces them in a text, line by line too,
 * `inspect` prints a thrown value without them, and `areIn` finds one anywhere in a value.
 */
export type Secrets = {
  readonly note: (value: unknown) => void;
  readonly hide: (text: string) => string;
  readonly inspect: (thrown: unknown) => string;
  readonly areIn: (value: unknown) => boolean;
};

function textOf(value: unknown): string | null {
  return typeof value === "string" || typeof value === "number" ? String(value) : null;
}

function inspected(text: string, quote: string): string {
  return text
    .split(QUOTE)
    .map((part) => inspect(part, { maxStringLength: null }).slice(QUOTE.length, -QUOTE.length))
    .join(quote);
}

function writtenForms(text: string): readonly string[] {
  const json = JSON.stringify(text).slice(1, -1);
  return [text, json].flatMap((form) => [
    form,
    inspected(form, QUOTE),
    inspected(form, `\\${QUOTE}`),
  ]);
}

function linesOf(text: string): readonly string[] {
  return text
    .split(LINE_ENDING)
    .map((line) => line.trim())
    .filter((line) => LETTER_OR_DIGIT.test(line));
}

export function createSecrets(): Secrets {
  let longestFirst: readonly string[] = [];
  const hide = (text: string): string =>
    longestFirst
      .reduce<readonly string[]>((parts, form) => parts.flatMap((part) => part.split(form)), [text])
      .join(HIDDEN);
  const areIn = (value: unknown): boolean => {
    const text = textOf(value);
    if (text !== null) return hide(text) !== text;
    return typeof value === "object" && value !== null && Object.values(value).some(areIn);
  };
  return {
    note: (value) => {
      const text = textOf(value);
      if (text === null || text.trim() === "") return;
      const forms = [text, ...linesOf(text)].flatMap(writtenForms);
      longestFirst = [...new Set([...longestFirst, ...forms])].toSorted(
        (one, other) => other.length - one.length,
      );
    },
    hide,
    inspect: (thrown) =>
      longestFirst.length === 0
        ? inspect(thrown)
        : hide(inspect(thrown, { maxStringLength: null })),
    areIn,
  };
}
