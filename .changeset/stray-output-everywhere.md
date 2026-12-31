---
"@aclx/core": minor
---

`testCli` notices everything the CLI prints to stdout: in `confirm`, in a schema, in a returned stream, while a module loads and under a Discovery flag, not only in a handler or the Dependencies factory. `run` now rejects with the `Stray output` error, whose stack leads to the line that printed, instead of giving an `INTERNAL` Envelope that the real CLI would never write. `checkCli` reports it as a problem.

A test that passed can fail with this version: remove the output it names. A test that expects `INTERNAL` for such output has to expect that `run` rejects.
