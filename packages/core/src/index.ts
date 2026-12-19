/**
 * The registry an app augments with its CLI, so that typed APIs such as `next()` and `testCli` know its command tree.
 */
export interface Register {}

export { defineCli, defineCommand } from "./modules/definition/define.ts";
export type {
  Cli,
  Command,
  CommandLoader,
  Commands,
  Execution,
} from "./modules/definition/define.ts";
export type { Envelope, ErrorCode, Failure, Success } from "./modules/envelope/envelope.ts";
export { run } from "./modules/pipeline/run.ts";
