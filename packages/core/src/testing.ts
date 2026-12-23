/** How to use these is in `docs/testing.md` of this package. */

export { assertFail, assertOk } from "./modules/testing/assert.ts";
export { checkCli } from "./modules/testing/check-cli.ts";
export type { CheckOptions, CliProblem } from "./modules/testing/check-cli.ts";
export { testCli } from "./modules/testing/test-cli.ts";
export type {
  CommandResult,
  RunFlags,
  RunOptions,
  RunResult,
  TestClient,
  TestOptions,
  TypedRunOptions,
} from "./modules/testing/test-cli.ts";
