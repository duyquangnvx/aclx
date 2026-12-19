# next() names its target by Command path and types its input through the target's `input` export

`next('issue reopen', { id })` names the target command by its Command path, checked at compile time against the CLI a developer registers once (`declare module '@aclx/core' { interface Register { cli: typeof cli } }`), and types the input through the target module's named export `input`, never through its `default` export. Commands load lazily ([ADR 0010](0010-shipped-resources-are-declared-on-the-cli-and-read-at-runtime.md)), so a command does not know where it is mounted, and any type that reaches the target's `default` export runs through its handler's inferred return type: when a command suggests itself or two commands suggest each other, which is the common case, TypeScript reports TS7022 and the input type collapses to `any`. The `input` shape's type does not depend on any handler, so looking it up through the registered tree breaks the cycle; a tsc prototype (TS 7.1.2 and 5.9.3) passed for one-way, mutual and self references and rejected an extra field, a wrong-typed field and an unknown path in each.

## Considered Options

- Each command declares its own path and `next` takes the command (`next(Close, input)`): the type needs the target's `default` and cycles; the call also imports the target's module, with its handler and dependencies, as a value.
- A string path with the target typed by `import type` (`next<typeof Close>('issue close', input)`): cycles the same way, and the path is unchecked.
- The registered tree looked up through `default`: the path stays checked, but the input cycles.
- A string path plus the target's input shape imported by the caller (`next('issue reopen', reopenInput, input)`): no cycle and no registration, but a mistyped path only shows at runtime.
- Annotating each handler's return type: passes everywhere, but pushes the cost onto every command that suggests another.

## Consequences

- A command that is a target of `next` must `export const input` and pass that same object to `defineCommand`; without it the call is a type error whose message says so. Every command exports `input`: `defineCli` requires it by type if a prototype shows no TS7022, else `checkCli` checks it ([ADR 0017](0017-app-rules-are-enforced-by-types-and-the-test-harness-not-by-lint.md)).
- A CLI that calls `next` without registering `Register` gets a type error explaining the `declare module` block; there is no untyped fallback. A program holding several CLIs registers their union, and a path from the wrong CLI is caught at render. Only leaf commands are targets.
- At runtime the framework loads the one target by its Command path on the failure path, validates the input against its schema, checks `mod.input === mod.default.input`, and renders argv by [ADR 0006](0006-each-field-has-one-argv-form-and-sources-never-override.md). If any of this fails, the failure keeps its code and `recovery.strategy`, drops `command`, and adds a warning to `meta.warnings`: a broken suggestion never hides the failure the caller branches on.
- `Register` holds the whole CLI, so the test harness and a success-side `next` can type Command paths from it later without a new registration.
