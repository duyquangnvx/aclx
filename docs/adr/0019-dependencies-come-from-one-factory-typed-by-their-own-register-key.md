# Dependencies come from one factory on the CLI, typed by their own Register key, and no plugin contract ships

A handler receives the app's Dependencies as `run({ input, deps })`, beside the keys the framework provides (`plan`, `idempotencyKey`, `page`, `warn`), never mixed into one `ctx` object as in the source. The app builds them in one factory on `defineCli({ deps })`, which the framework calls once per Run that reaches its handler, and types them through a key of their own, `interface Register { cli: typeof cli; deps: AppDeps }`, where `AppDeps` comes from a module that imports no command. We chose a separate key over reading the factory's type through `Register['cli']` because a tsc prototype (TS 7.1.2 and 5.9.3, `prototypes/handler-context-types`) showed that once `defineCli`'s parameter reads a command's `default` export, as the `input` check of [ADR 0017](0017-app-rules-are-enforced-by-types-and-the-test-harness-not-by-lint.md) does, `deps`, `next()` and `testCli` all collapse to `any` with TS7022. The MVP ships no plugin contract: no caller beside the app itself needs commands, global flags, hooks or middleware from outside, so the factory is the one place a plugin would later contribute to.

## Considered Options

- The factory's type through `Register['cli']`: no second registration, but it cycles through every handler as soon as anything on `defineCli` reads `default`.
- An app-bound helper (`export const defineCommand = createCommands<AppDeps>()`): types `deps` correctly, but nothing ties it to the factory given to `defineCli`, so a factory of the wrong shape compiles, and commands import `defineCommand` from the app instead of core.
- A factory per command, or module-level singletons: a singleton runs on import and cannot be replaced by a test; per-command factories spread one app's wiring over every command.
- A plugin contract in the MVP (commands, global options, typed context, hooks, middleware, error definitions, as the source proposed): one seam with a single adapter, whose shape would be guessed before auth, config profiles or update checks exist to use it.
- An app logger with levels printed to stderr under `--verbose`/`--debug`: stderr carries only the failure Envelope ([ADR 0001](0001-success-on-stdout-failure-envelope-on-stderr.md)) and stays empty for `--context`.

## Consequences

- The factory runs after Binding, the Zod parse, Resource resolution and the `--yes` check, just before `plan` or `run`: invalid input and Discovery flags never initialise the app, and `checkCli` and `next()`'s target loading never call it. `--all` reuses one build; every `testCli` run builds anew.
- The factory receives a read-only view of the Host, `{ env, cwd, warn }`, so a test's hermetic environment applies to it; the Host itself stays internal ([ADR 0014](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md)).
- If the value it returns has `[Symbol.asyncDispose]`, the framework awaits it after the handler; a failure there becomes a warning in `meta.warnings`, not a failed Run.
- A factory that throws fails the Run as `INTERNAL`; one written as `{ errors: [...] as const, create }` may return `fail()` with those codes. Both have `outcome: 'not_started'`, and the declared codes join every leaf's `errors` in `--schema` and in `testCli`'s typed result.
- The framework does not wrap keys in lazy getters, which would defer an initialisation failure into the handler and break disposal; a factory should build cheap clients that connect on first use.
- Type errors name the fix when a factory has no `Register['deps']`, when `Register['deps']` has no factory, or when the factory's shape differs; a CLI without a factory has no `deps` key.
- `testCli(cli, { deps })` replaces the factory, per client or per run, with one of the full shape; it accepts only a factory, so every Run still gets a fresh build. Without it the real factory runs on the hermetic Host.
- App code gets `warn(message)`, which goes to `meta.warnings`, and no logger; `verbose` and `debug` stay reserved flags ([ADR 0007](0007-framework-flags-share-the-namespace-through-a-closed-reserved-list.md)).
- No Direction-A piece becomes a public `@aclx/core/<piece>` subpath in the MVP ([ADR 0012](0012-one-package-one-entry-and-a-dependency-test-for-splitting.md)); a plugin contract, opened later, contributes through the Dependencies factory and the command tree.
