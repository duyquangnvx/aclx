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
  Json,
  ShippedPath,
} from "./modules/definition/define.ts";
export type { CliContext } from "./modules/discovery/discovery.ts";
export type {
  DiscoveryEnvelope,
  Envelope,
  ErrorCode,
  Failure,
  Success,
  Warning,
} from "./modules/envelope/envelope.ts";
export { run } from "./modules/pipeline/run.ts";
