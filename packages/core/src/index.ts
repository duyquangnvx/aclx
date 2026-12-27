/**
 * The registry an app augments with its CLI, so that typed APIs such as `next()` and `testCli` know its command tree.
 * The docs of this package start at `../README.md` and go on in `../docs/`.
 */
export interface Register {}

export type { IdempotencyKey } from "./modules/binding/binding.ts";
export type { Commands, Group } from "./modules/command-tree/tree.ts";
export { defineCli, defineCommand, defineGroup } from "./modules/definition/define.ts";
export type { SettingsOf } from "./modules/settings/settings.ts";
export type {
  AuthDeclaration,
  AuthEndpoints,
  AuthOptions,
  SignInMethod,
} from "./modules/definition/auth.ts";
export { next } from "./modules/definition/next.ts";
export type {
  Artifacts,
  Cli,
  Command,
  CommandLoader,
  Example,
  Execution,
  ShippedPath,
} from "./modules/definition/define.ts";
export type {
  Deps,
  DepsDeclaration,
  DepsFactory,
  HostView,
  SignedInView,
} from "./modules/definition/deps.ts";
export type {
  CatalogError,
  DeclarableCode,
  ErrorCode,
  Json,
  Outcome,
  RecoveryStrategy,
} from "./modules/envelope/catalog.ts";
export type { CliContext } from "./modules/discovery/discovery.ts";
export type {
  CollectionMeta,
  DiscoveryEnvelope,
  DryRun,
  Envelope,
  Failure,
  Success,
  Warning,
} from "./modules/envelope/envelope.ts";
export { fail } from "./modules/envelope/fail.ts";
export type { Failed, InvalidInput } from "./modules/envelope/fail.ts";
export { pending } from "./modules/envelope/pending.ts";
export type { Pending } from "./modules/envelope/pending.ts";
export type { Suggestion } from "./modules/envelope/suggestion.ts";
export { run } from "./modules/pipeline/run.ts";
export { collection, page } from "./modules/schema/collection.ts";
export type { Collection, Page } from "./modules/schema/collection.ts";
export { content } from "./modules/schema/content.ts";
export { t } from "./modules/schema/resource.ts";
export type {
  DeliverIo,
  FileSource,
  ImageFormat,
  ImageRef,
  ImageSource,
  OutputFlags,
  OpenedFile,
  Resolution,
  ResolveIo,
  ResourceType,
  TypeDefinition,
} from "./modules/schema/resource.ts";
export type { Dirs } from "./modules/workspace/dirs.ts";
export type { FileRef } from "./modules/workspace/workspace.ts";
