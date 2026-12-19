import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";
import rule from "./max-file-tokens.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

const sized = (characters) => `export const a = "${"x".repeat(characters - 20)}";`;

ruleTester.run("max-file-tokens", rule, {
  valid: [{ code: sized(400), options: [{ max: 100 }] }],
  invalid: [
    {
      code: sized(401),
      options: [{ max: 100 }],
      errors: [
        {
          message:
            "About 101 tokens, over the 100-token budget. Split the file along a seam: move code behind its own interface into another file.",
        },
      ],
    },
  ],
});
