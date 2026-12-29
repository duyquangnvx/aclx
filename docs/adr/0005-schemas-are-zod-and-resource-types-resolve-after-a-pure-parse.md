# Schemas are Zod; the framework adds only Resource types, resolved after a pure parse

A developer describes every plain field with Zod 4 (a peer dependency, imported from `zod`, not re-exported), and the framework's `t` namespace holds only Resource types (`t.image()`, `t.file()`, …) and `defineType`. A Resource type is itself a Zod schema, so it nests in `z.object` and `z.array` like any other. Parsing runs in two phases: Zod validates the wire values synchronously and without I/O, then the framework calls each Resource type's `resolve(wire, ctx)` before the handler runs, so a missing file is an input error with a field path, and `ctx` is per invocation rather than global state. The source leaned towards a framework-native `t.string()`/`t.object()` API; we chose Zod-native because the framework would otherwise maintain a second validation library (`t.union`, `t.record`, `t.lazy`, …) and developers would learn a second set of combinators for no added behaviour.

## Considered Options

- Framework-native `t.*` with Zod only at the leaves (design A in [the prototype](https://github.com/duyquangnvx/issues/issues/805)): cheaper type-checking (about 420 instantiations per command against 1,465), but its own `t.object`, `t.array` and every later combinator, and its own JSON Schema output.
- `t.*` primitives as shortcuts over Zod: a pass-through that gives each field two spellings.
- Resolution as an async Zod transform: no per-invocation context without global state.
- A Standard Schema adapter (Valibot, ArkType) in the MVP: a Resource type could then no longer be a Zod schema.

## Consequences

- The output side's types walk a closed list of Zod wrappers (optional, nullable, array, object, union) to find Resource types; any other wrapper hiding one is a type error, never a silent fallback to the wire type. Generic constraints stay flat, or TypeScript expands them without end.
- A schema that refers to itself may hold only plain data, in `input` and `output` alike; `defineCommand` throws when a Resource type sits inside the cycle. Core replaces each Resource type in a schema (by its wire value to parse, by its reference for `--schema`), so it would have to rebuild the cycle, and nothing needs that yet. This is an aclx choice.
- The types look for a Resource type or a Collection 8 levels deep, because a search through a schema that refers to itself has to stop somewhere. Deeper than that a Resource type is typed as its wire value, the one exception to "never a silent fallback"; the checks at runtime have no limit. This is an aclx choice.
- `z.any()` in an output takes any value, as `z.unknown()` does: a plain field is Zod's business. This is an aclx choice.
- A handler may write a literal or a tuple in place. TypeScript checks the returned expression before it has inferred `output`, and widens `"open"` to `string` unless the expected type holds a literal. So `defineCommand` has a type parameter, `Hint`, whose constraint holds literals and tuples; nothing infers it, so it ends up `never` and a wrong literal is still reported against the values the schema allows. Two alternatives made those messages worse on TypeScript 7: a branded literal in the return type, and a `const` type parameter for the returned value. This is an aclx choice.
- A literal that is the whole output of an `async` handler still needs `as const`. TypeScript keeps such a literal only when it can read the type inside the expected `Promise`, which is not inferred yet at that point; objects, tuples and handlers that are not `async` are not affected.
- `--help` lists a schema that refers to itself down to the first object that leads back to one above it, and calls that `object`. Listing every path instead grows exponentially with the number of schemas that refer to each other. This is an aclx choice.
- A Resource type allows only value-preserving chains (`.optional()`, `.nullable()`, `.describe()`, `.meta()`): a `.transform()`, `.refine()` or `.pipe()` would run in the first phase and see the wire value, not the Source its type promises.
- Type-inference guarantees are tested as types in the framework's CI, against the lowest supported TypeScript and Zod.
- The lowest Zod is 4.5.0. Its JSON Schema closes a tuple with `items: false`, by which core refuses an issue of `fail('INVALID_INPUT')` whose path lies outside the tuple, and writes a nullable string as a list of types, so `--schema` has one form whichever Zod the app installs. Earlier versions of Zod 4 do neither.
