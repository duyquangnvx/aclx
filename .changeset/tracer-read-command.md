---
"@aclx/core": minor
---

Add `defineCli`, `defineCommand` and `run(cli)`: a CLI of lazily loaded `read` commands writes a validated result as one success Envelope line to stdout. A thrown error or a result that breaks the output schema is `INTERNAL` (exit 5) and an unknown command is `UNKNOWN_COMMAND` with did-you-mean candidates (exit 2), each as one failure Envelope line on stderr. `@aclx/core/testing` adds `testCli(cli).run(argv)`, which runs the same pipeline on a fake Host.
