import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";

import rule from "./glossary-terms.js";

RuleTester.describe = describe;
RuleTester.it = it;

const glossary = join(mkdtempSync(join(tmpdir(), "glossary-")), "GLOSSARY.md");
writeFileSync(glossary, "**Customer**:\nA person who pays.\n_Avoid_: client, account holder\n");
const options = [{ glossary }];
const allowing = [{ glossary, allow: ["client error"] }];

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

ruleTester.run("glossary-terms", rule, {
  valid: [
    { code: "export const customerName = 'Ada';", options },
    { code: "import { clientId } from 'vendor'; export const id = clientId;", options },
    {
      code: "export const client = 1;",
      options: [{ glossary: join(tmpdir(), "missing-GLOSSARY.md") }],
    },
    { code: "export const clientErrorCode = 400;", options: allowing },
  ],
  invalid: [
    {
      code: "export const clientName = 'Ada';",
      options: allowing,
      errors: [{ messageId: "avoided" }],
    },
    { code: "export const clientName = 'Ada';", options, errors: [{ messageId: "avoided" }] },
    {
      code: "export function findAccountHolder(): void {}",
      options,
      errors: [{ messageId: "avoided" }],
    },
    {
      code: "export type CLIENT_ROW = { id: string };",
      options,
      errors: [{ messageId: "avoided" }],
    },
    {
      code: "export function pay(client: string): string { return client; }",
      options,
      errors: [{ messageId: "avoided" }],
    },
  ],
});
