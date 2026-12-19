import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";
import rule from "./no-pass-through.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

ruleTester.run("no-pass-through", rule, {
  valid: [
    { code: "export { parse } from './lib/parse.ts';\nexport type { Ast } from './lib/ast.ts';" },
    { code: "export { parse } from '../parser/index.ts';\nexport { tidy } from './lib/tidy.ts';" },
    { code: "export { parse } from '../parser/index.ts';\nexport const version = 1;" },
    { code: "" },
  ],
  invalid: [
    {
      code: "export { parse } from '../parser/index.ts';",
      errors: [{ messageId: "passThrough" }],
    },
    {
      code: "export * from '../parser/index.ts';\nexport type { Schema } from 'zod';",
      errors: [{ messageId: "passThrough" }],
    },
  ],
});
