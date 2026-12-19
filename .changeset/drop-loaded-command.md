---
"@aclx/core": minor
---

The root entry no longer exports `LoadedCommand`, the pipeline's internal view of a loaded command. To upgrade, type a command with `Command` or the value `defineCommand` returns.
