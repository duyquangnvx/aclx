import type { Register } from "../../index.ts";
import {
  type DeclarableCode,
  isDeclarableCode,
  type RecoveryStrategy,
} from "../envelope/catalog.ts";
import type { AnyInvalidInput, Failed, ReturnedFailure } from "../envelope/fail.ts";
import type { Shape } from "../binding/binding.ts";
import type { AuthDeclaration, GiveToken } from "./auth.ts";
import type { SettingsOf } from "../settings/settings.ts";
import type { Dirs } from "../workspace/dirs.ts";

type HostFacts = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly dirs: Dirs;
  readonly warn: (message: string) => void;
  readonly signal: AbortSignal;
};

/** What the Dependencies factory receives: a read-only view of the Host, the Run's `signal`, and, as `HostView<typeof settings>`, the Settings the CLI declares. */
export type HostView<S extends Shape = never> = [S] extends [never]
  ? HostFacts
  : HostFacts & { readonly settings: SettingsOf<S> };

/** What the factory of a CLI with `auth` receives, as `SignedInView<typeof settings>`: `token()` gives the access token of the sign-in, and `token({ refused })` a newer one after the service answered the token `refused` with 401, or it rejects when there is none. A command with `auth: false` may run without one, and `token()` then rejects. */
export type SignedInView<S extends Shape> = HostView<S> & {
  readonly token: GiveToken;
};

/** What the factory of a CLI with these declarations receives. */
export type ViewOf<S extends Shape, A extends AuthDeclaration> = [A] extends [never]
  ? HostView<S>
  : SignedInView<S>;

type RegisteredDeps = Register extends { readonly deps: infer D } ? D : never;

/** The app's Dependencies as handlers receive them: `Register['deps']` without the factory's `fail()` results. */
export type Deps = Exclude<RegisteredDeps, ReturnedFailure>;

/** The codes the registered factory's `fail()` returns, which a handler's `fail()` may return too; read from `Register['deps']` because `Register['cli']` would make every handler's type depend on its own CLI. */
export type FactoryCode = Extract<RegisteredDeps, Failed>["code"];

/** Adds the `deps` key to handler arguments once the app registers `Register['deps']`. */
export type WithDeps<T> = [Deps] extends [never] ? T : T & { readonly deps: Deps };

type FactoryResult<E extends DeclarableCode> =
  // oxlint-disable-next-line typescript/no-redundant-type-constituents -- Deps is never until the app registers Register['deps'].
  Deps | Failed<E, "not_applied", RecoveryStrategy | undefined, undefined>;

/** A Dependencies factory: it builds `Register['deps']` from the view `V`, or returns `fail()` with one of the declared codes `E` and no `command`. */
export type DepsFactory<
  E extends DeclarableCode = DeclarableCode,
  V extends HostView = HostView,
> = (view: V) => FactoryResult<E> | Promise<FactoryResult<E>>;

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

type Suggests = "The deps factory's fail() cannot suggest a command; only handlers do";

type NoInput =
  "The deps factory cannot fail('INVALID_INPUT'), since it never gets the input; only a handler or a plan does";

type FailureProblem<E extends DeclarableCode, F extends Failed> = [Exclude<F["code"], E>] extends [
  never,
]
  ? [Exclude<F["command"], undefined>] extends [never]
    ? never
    : Suggests
  : Undeclared<Exclude<F["code"], E>>;

type ValueProblem<E extends DeclarableCode, V> = [Exclude<V, ReturnedFailure>] extends [Deps]
  ? [Extract<V, AnyInvalidInput>] extends [never]
    ? FailureProblem<E, Extract<V, Failed>>
    : NoInput
  : WrongShape;

type OtherSettings =
  "The deps factory asks for other Settings than those defineCli({ settings }) declares";

type NoAuth = "The deps factory asks for token(), which needs defineCli({ auth })";

type AsksForToken<Asked, Given> = Asked extends { readonly token: unknown }
  ? Given extends { readonly token: unknown }
    ? false
    : true
  : false;

type SettingKeys<V> = V extends { readonly settings: infer T } ? keyof T : never;

type AskedProblem<Asked, Given> = [Exclude<SettingKeys<Asked>, SettingKeys<Given>>] extends [never]
  ? [Given] extends [Asked]
    ? never
    : AsksForToken<Asked, Given> extends true
      ? NoAuth
      : Asked extends { readonly settings: unknown }
        ? OtherSettings
        : WrongShape
  : OtherSettings;

type FactoryProblem<E extends DeclarableCode, M, V> = M extends {
  readonly default: (view: infer Asked) => infer R;
}
  ? [AskedProblem<Asked, V>] extends [never]
    ? ValueProblem<E, Awaited<R>>
    : AskedProblem<Asked, V>
  : WrongShape;

type DepsProblem<E extends DeclarableCode, M, V> = [M] extends [never]
  ? [RegisteredDeps] extends [never]
    ? never
    : MissingFactory
  : [RegisteredDeps] extends [never]
    ? MissingRegistration
    : FactoryProblem<E, M, V>;

/** Names the fix when the factory and `Register['deps']` do not come as a pair, or the factory has the wrong shape. */
export type DepsChecks<E extends DeclarableCode, M, V> = [DepsProblem<E, M, V>] extends [never]
  ? unknown
  : { readonly deps: DepsProblem<E, M, V> };

/** Throws when `deps.errors` lists a code a factory may not return. */
export function checkDeps(deps: { readonly errors?: readonly string[] } | undefined): void {
  const rejected = (deps?.errors ?? []).filter((code) => !isDeclarableCode(code));
  if (rejected.length > 0) {
    throw new TypeError(
      `defineCli() expected deps.errors to list catalog codes a handler may return, got ${rejected.join(", ")}`,
    );
  }
}
