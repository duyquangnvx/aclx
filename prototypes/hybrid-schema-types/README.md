# PROTOTYPE, throwaway: hybrid schema type inference

Answers [Can TypeScript infer handler types from mixed Zod and resource types?](https://github.com/duyquangnvx/issues/issues/805). Types only, no runtime.

```sh
pnpm install
pnpm check    # must pass: every Expect<Equal<…>> and @ts-expect-error in src/cases-*.ts holds
pnpm errors   # must fail: prints the messages for the deliberate mistakes in src/*.errors.ts
```

Checked with TypeScript 7.1.2 and 5.9 (`node node_modules/ts59/bin/tsc -p tsconfig.json`), zod 4.6.7.

- `src/design-a.ts`: resource types are framework values; `t.object` / `t.array` nest mixed fields, Zod schemas are leaves.
- `src/design-b.ts`: a resource type is a Zod schema (wire string to resolved source) with a phantom for the output direction; nesting uses plain `z.object`.

Findings are in the issue's resolution comment.

Type-check cost (TypeScript 5.9 `--extendedDiagnostics`, one command with nested mixed input and output): about 80k instantiations are Zod's own fixed cost. Each further `defineCommand` adds about 420 (A) or 1,465 (B), roughly 15 ms.
