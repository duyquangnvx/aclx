# PROTOTYPE: can `defineCli` require every command to export `input` without TS7022?

Throwaway. Answers duyquangnvx/issues#838. Built on `prototypes/testing-client-types` (zod, `typescript` 7.1.2, `ts59` = 5.9.3), whose `node_modules` it reuses.

`./run.sh` runs each variant (`defineCli` baseline, A, B, D in `src/core.ts`) with all commands exporting `input` and with `commands/legacy.ts` (no `input`) mounted, on both TS versions. `commands/drift.ts` exports an `input` whose type differs from the one passed to `defineCommand`.

| Variant | clean | missing `input` | drifted `input` | instantiations 7.1 / 5.9 |
|---|---|---|---|---|
| baseline | pass | not caught | not caught | 86,640 / 83,844 |
| A: requirement in the `Loader` constraint | pass | collapses: TS2589/TS5114, whole tree `any`, 12 errors | – | – |
| B: mapped check, `input` present | pass, no TS7022 | 1 error naming `"legacy"` | not caught | 86,764 / 83,970 |
| D: B + `input` type equals `default.input` | pass, no TS7022 | 1 error naming `"legacy"` | 1 error naming `"drift"` | 87,977 / 85,180 |

Verdict: D. The check sits on `defineCli`'s parameter, not in the registered tree `next()` reads, so reaching `default` there does not cycle. Same-typed schemas with different refinements still need `checkCli`'s runtime `mod.input === mod.default.input`.
