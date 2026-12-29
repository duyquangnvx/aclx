import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";
import { noProcess } from "./no-process.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const filename = "/repo/packages/core/src/modules/pipeline/run.ts";
const host = "/repo/packages/core/src/modules/host/real.ts";
const outsideHost = [{ messageId: "outsideHost" }];
const exit = [{ messageId: "exit" }];
const both = [{ messageId: "outsideHost" }, { messageId: "exit" }];

ruleTester.run("no-process", noProcess, {
  valid: [
    { code: "const args = process.argv.slice(2);", filename: host },
    { code: "process.exitCode = 1;", filename: host },
    { code: "const { stdout, env } = process;", filename: host },
    { code: "import { argv } from 'node:process'; const first = argv[2];", filename: host },
    { code: "const vars = (await import('node:process')).env;", filename: host },
    { code: "const host = { exit() {} }; host.exit();", filename },
    { code: "let alias = { exit() {} }; alias.exit(); alias = { exit() {} };", filename },
    {
      code: "const settings = { global: { process: 1 } }; const value = settings.global.process;",
      filename,
    },
    { code: "function run(process: { argv: string[] }) { return process.argv; }", filename },
    { code: "const process = { argv: [] }; const args = process.argv;", filename },
    { code: "const settings = { process: 1 }; const value = settings.process;", filename },
    { code: "const stage = label('node:process');", filename },
    { code: "let g; g = { process: 1 }; const value = g.process;", filename },
    { code: "import { platform } from 'node:os'; const name = platform();", filename },
  ],
  invalid: [
    { code: "const args = process.argv;", filename, errors: outsideHost },
    {
      code: "const args = process.argv;",
      filename,
      errors: [{ message: /src\/modules\/host\//u }],
    },
    { code: "const port = process.env.PORT;", filename, errors: outsideHost },
    { code: "process.stdout.write('x');", filename, errors: outsideHost },
    { code: "process.exitCode = 1;", filename, errors: outsideHost },
    { code: "const { argv } = process;", filename, errors: outsideHost },
    { code: "const args = globalThis.process.argv;", filename, errors: outsideHost },
    { code: 'const args = globalThis["process"].argv;', filename, errors: outsideHost },
    { code: "const args = global.process.argv;", filename, errors: outsideHost },
    { code: "import { argv } from 'node:process';", filename, errors: outsideHost },
    { code: "import proc from 'process'; const args = proc.argv;", filename, errors: outsideHost },
    { code: "import * as proc from 'node:process';", filename, errors: outsideHost },
    { code: "const proc = await import('node:process');", filename, errors: outsideHost },
    {
      code: "const args = process.argv;",
      filename: "/repo/packages/core/src/modules/hosting/index.ts",
      errors: outsideHost,
    },
    { code: "process.exit(1);", filename: host, errors: exit },
    { code: "process.exit(1);", filename, errors: both },
    {
      code: "process.exit(1);",
      filename: host,
      errors: [{ message: /process\.exitCode/u }],
    },
    { code: 'process["exit"](1);', filename: host, errors: exit },
    { code: "globalThis.process.exit(1);", filename: host, errors: exit },
    { code: "const { exit } = process; exit(1);", filename: host, errors: exit },
    { code: "const { exit: stop } = process; stop(1);", filename: host, errors: exit },
    { code: "const alias = process; alias.exit(1);", filename: host, errors: exit },
    { code: "let alias; alias = process; alias.exit(1);", filename: host, errors: exit },
    { code: "global.process.exit(1);", filename: host, errors: exit },
    { code: "(process as NodeJS.Process).exit(1);", filename: host, errors: exit },
    { code: "(process satisfies object).exit(1);", filename: host, errors: exit },
    { code: "process!.exit(1);", filename: host, errors: exit },
    { code: "process?.exit(1);", filename: host, errors: exit },
    {
      code: "const alias = process; const again = alias; again.exit(1);",
      filename: host,
      errors: exit,
    },
    { code: "import { exit } from 'node:process'; exit(1);", filename: host, errors: exit },
    { code: "import proc from 'node:process'; proc.exit(1);", filename: host, errors: exit },
    { code: "import * as proc from 'process'; proc.exit(1);", filename: host, errors: exit },
    { code: "(await import('node:process')).exit(1);", filename: host, errors: exit },
    {
      code: "const proc = await import('node:process'); proc.exit(1);",
      filename: host,
      errors: exit,
    },
    { code: "export { argv } from 'node:process';", filename, errors: outsideHost },
    { code: "export { exit } from 'node:process';", filename, errors: both },
    { code: "export { exit as stop } from 'process';", filename: host, errors: exit },
    { code: "export * from 'node:process';", filename, errors: outsideHost },
    { code: "export * as proc from 'node:process';", filename, errors: outsideHost },
    { code: "const g = globalThis; const env = g.process.env;", filename, errors: outsideHost },
    { code: "const env = (globalThis as object).process.env;", filename, errors: outsideHost },
    { code: "const { process } = globalThis;", filename, errors: outsideHost },
    { code: "const { process: proc } = globalThis; proc.exit(1);", filename: host, errors: exit },
    { code: "const g = globalThis; g.process.exit(1);", filename: host, errors: exit },
    { code: "let g; g = globalThis; const env = g.process.env;", filename, errors: outsideHost },
    { code: "let env; ({ process: env } = globalThis);", filename, errors: outsideHost },
    { code: "const run = ({ process } = globalThis) => 1;", filename, errors: outsideHost },
    { code: "const { process: { exit } } = globalThis;", filename: host, errors: exit },
    {
      code: "const { process: proc = other } = globalThis; proc.exit(1);",
      filename: host,
      errors: exit,
    },
    {
      code: "const { process: { exit: stop } = other } = globalThis;",
      filename: host,
      errors: exit,
    },
  ],
});
