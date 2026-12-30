import * as fc from "fast-check";
import { describe, expect, test } from "vitest";

import { createSecrets } from "./secrets.ts";

const WORDS = ["Kq7wZ", "Xv3jB", "Pf9mR", "Ht5cN"] as const;
const SEPARATORS = [
  "'",
  '"',
  "`",
  "\\",
  "\\'",
  "\n",
  "\r\n",
  "\r",
  "\n  ",
  "\t",
  "\0",
  "\u001B[0m",
  "\u2028",
  "\u00E9",
  "\u{1F511}",
  "\uD83D",
  "${",
  " ",
  "'\"`",
] as const;

const secret = fc
  .record({
    words: fc.shuffledSubarray([...WORDS], { minLength: 1 }),
    separators: fc.array(fc.constantFrom(...SEPARATORS), {
      minLength: WORDS.length + 1,
      maxLength: WORDS.length + 1,
    }),
  })
  .map(({ words, separators }) =>
    [...words.map((word, index) => `${separators[index] ?? ""}${word}`), separators.at(-1)].join(
      "",
    ),
  );

const around = fc.constantFrom("", " ", "'", '"', "got '", "\n", "at line 1: ", "x".repeat(90));

const SHAPES: readonly ((text: string) => unknown)[] = [
  (text) => text,
  (text) => new Error(text),
  (text) => new Error("Refused", { cause: text }),
  (text) => new Error("Refused", { cause: new Error(text) }),
  (text) => Object.assign(new Error("Refused"), { sent: text, tried: [text, text] }),
  (text) => new AggregateError([new Error(text), text], "Refused"),
  (text) => new Error(`Refused ${JSON.stringify({ password: text })}`),
  (text) => new Error("Refused", { cause: JSON.stringify({ password: text }) }),
  (text) => ({ [text]: { deep: [text] } }),
  (text) => new Map([[text, new Set([text])]]),
];

const shownWords = (output: string): readonly string[] =>
  WORDS.filter((word) => output.includes(word));

const PROPERTY_RUNS = 1000;

describe("a noted secret", () => {
  test("leaves no word of it in a text that repeats it", () => {
    fc.assert(
      fc.property(secret, around, around, (value, before, after) => {
        const secrets = createSecrets();
        secrets.note(value);
        const text = `${before}${value}${after}`;

        expect(shownWords(secrets.hide(text))).toEqual([]);
        expect(shownWords(secrets.hide(JSON.stringify({ text })))).toEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  test("leaves no word of it in the print of a thrown value, wherever that holds it", () => {
    fc.assert(
      fc.property(
        secret,
        around,
        around,
        fc.constantFrom(...SHAPES),
        (value, before, after, shape) => {
          const secrets = createSecrets();
          secrets.noteForInspect(value);

          const printed = secrets.inspect(shape(`${before}${value}${after}`));

          expect(shownWords(printed)).toEqual([]);
        },
      ),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
