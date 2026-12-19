import type { Register } from "../../index.ts";
import { type DeclarableCode, isDeclarableCode } from "../envelope/catalog.ts";
import type { Failed } from "../envelope/fail.ts";
import type { Dirs } from "../workspace/dirs.ts";

/** The read-only view of the Host that the Dependencies factory receives. */
export type HostView = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly dirs: Dirs;
  readonly warn: (message: string) => void;
};

type RegisteredDeps = Register extends { readonly deps: infer D } ? D : never;

/** The app's Dependencies as handlers receive them: `Register['deps']` without the factory's `fail()` results. */
export type Deps = Exclude<RegisteredDeps, Failed>;

/** Adds the `deps` key to handler arguments once the app registers `Register['deps']`. */
export type WithDeps<T> = [Deps] extends [never] ? T : T & { readonly deps: Deps };

// oxlint-disable-next-line typescript/no-redundant-type-constituents -- Deps is never until the app registers Register['deps'].
type FactoryResult<E extends DeclarableCode> = Deps | Failed<E, "not_applied">;

/** A Dependencies factory: it builds `Register['deps']`, or returns `fail()` with one of the declared codes `E`. */
export type DepsFactory<E extends DeclarableCode = DeclarableCode> = (
  view: HostView,
) => FactoryResult<E> | Promise<FactoryResult<E>>;

type LoadedFactory = { build(view: HostView): unknown }["build"];

export type DepsModule = { readonly default: LoadedFactory };

/** The CLI's Dependencies: the codes its factory may `fail()` with, and a loader whose module default-exports the factory. */
export type DepsDeclaration<E extends DeclarableCode = DeclarableCode, M = DepsModule> = {
  readonly errors?: readonly E[];
  readonly load: () => Promise<M>;
};

type MissingRegistration =
  "A deps factory needs its type registered: declare module '@aclx/core' { interface Register { deps: AppDeps } }";

type MissingFactory =
  "Register['deps'] needs a factory: defineCli({ deps: { load: () => import('./deps.js') } })";

type WrongShape =
  "The deps module must default-export a factory (view: HostView) => Register['deps'] | fail(...)";

type Undeclared<C extends string> = `The deps factory's fail('${C}') needs '${C}' in deps.errors`;

type ValueProblem<E extends DeclarableCode, V> = [Exclude<V, Failed>] extends [Deps]
  ? [Exclude<Extract<V, Failed>["code"], E>] extends [never]
    ? never
    : Undeclared<Exclude<Extract<V, Failed>["code"], E>>
  : WrongShape;

type FactoryProblem<E extends DeclarableCode, M> = M extends {
  readonly default: (view: HostView) => infer R;
}
  ? ValueProblem<E, Awaited<R>>
  : WrongShape;

type DepsProblem<E extends DeclarableCode, M> = [M] extends [never]
  ? [RegisteredDeps] extends [never]
    ? never
    : MissingFactory
  : [RegisteredDeps] extends [never]
    ? MissingRegistration
    : FactoryProblem<E, M>;

/** Names the fix when the factory and `Register['deps']` do not come as a pair, or the factory has the wrong shape. */
export type DepsChecks<E extends DeclarableCode, M> = [DepsProblem<E, M>] extends [never]
  ? unknown
  : { readonly deps: DepsProblem<E, M> };

/** Throws when `deps.errors` lists a code a factory may not return. */
export function checkDeps(deps: { readonly errors?: readonly string[] } | undefined): void {
  const rejected = (deps?.errors ?? []).filter((code) => !isDeclarableCode(code));
  if (rejected.length > 0) {
    throw new TypeError(
      `defineCli() expected deps.errors to list catalog codes a handler may return, got ${rejected.join(", ")}`,
    );
  }
}
