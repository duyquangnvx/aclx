# Schemas are Zod; the framework adds only Resource types, resolved after a pure parse

A developer describes every plain field with Zod 4 (a peer dependency, imported from `zod`, not re-exported), and the framework's `t` namespace holds only Resource types (`t.image()`, `t.file()`, …) and `defineType`. A Resource type is itself a Zod schema, so it nests in `z.object` and `z.array` like any other. Parsing runs in two phases: Zod validates the wire values synchronously and without I/O, then the framework calls each Resource type's `resolve(wire, ctx)` before the handler runs, so a missing file is an input error with a field path, and `ctx` is per invocation rather than global state. The source leaned towards a framework-native `t.string()`/`t.object()` API; we chose Zod-native because the framework would otherwise maintain a second validation library (`t.union`, `t.record`, `t.lazy`, …) and developers would learn a second set of combinators for no added behaviour.

## Considered Options

- Framework-native `t.*` with Zod only at the leaves (design A in [the prototype](https://github.com/duyquangnvx/issues/issues/805)): cheaper type-checking (about 420 instantiations per command against 1,465), but its own `t.object`, `t.array` and every later combinator, and its own JSON Schema output.
- `t.*` primitives as shortcuts over Zod: a pass-through that gives each field two spellings.
- Resolution as an async Zod transform: no per-invocation context without global state.
- A Standard Schema adapter (Valibot, ArkType) in the MVP: a Resource type could then no longer be a Zod schema.

## Consequences

- The output side's types walk a closed list of Zod wrappers (optional, nullable, array, object, union) to find Resource types; any other wrapper hiding one is a type error, never a silent fallback to the wire type. Generic constraints stay flat, or TypeScript expands them without end.
- A Resource type allows only value-preserving chains (`.optional()`, `.nullable()`, `.describe()`, `.meta()`): a `.transform()`, `.refine()` or `.pipe()` would run in the first phase and see the wire value, not the Source its type promises.
- Type-inference guarantees are tested as types in the framework's CI, against the lowest supported TypeScript and Zod.
