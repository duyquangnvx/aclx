import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

import { host } from "../host/host.ts";

const CORE = "@aclx/core";
const STAND_IN = "judge:core";
const RESULT = pathToFileURL(host.variable("CHECK_RESULT")).href;

let real = "";

registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier !== CORE || context.parentURL === STAND_IN) return next(specifier, context);
    real = next(specifier, context).url;
    return { url: STAND_IN, format: "module", shortCircuit: true };
  },
  load: (url, context, next) => {
    if (url !== STAND_IN) return next(url, context);
    const testing = new URL("testing.js", real).href;
    return {
      format: "module",
      shortCircuit: true,
      source: `
        import { writeFileSync } from "node:fs";
        import { checkCli } from ${JSON.stringify(testing)};
        export * from ${JSON.stringify(real)};
        export async function run(cli) {
          const problems = await checkCli(cli);
          const found = problems.map(({ path, example, message }) => ({ path, example, message }));
          writeFileSync(new URL(${JSON.stringify(RESULT)}), JSON.stringify(found));
        }
      `,
    };
  },
});
