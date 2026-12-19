import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";
import rule from "./require-disable-description.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

ruleTester.run("require-disable-description", rule, {
  valid: [
    "// oxlint-disable-next-line no-console -- CLI output module\nconsole.log(1);",
    "// eslint-disable-next-line no-console -- CLI output module\nconsole.log(1);",
  ],
  invalid: [
    {
      code: "// oxlint-disable-next-line no-console\nconsole.log(1);",
      errors: [{ messageId: "missing" }],
    },
    {
      code: "/* eslint-disable no-console */\nconsole.log(1);",
      errors: [{ messageId: "missing" }],
    },
  ],
});
