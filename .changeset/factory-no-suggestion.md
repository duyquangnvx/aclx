---
"@aclx/core": minor
---

A Dependencies factory's `fail()` can no longer suggest a command: returning `fail(code, { command })` from the factory is a type error in `defineCli` and `DepsFactory`, and at runtime the framework keeps the failure, drops the command and adds a `NEXT_FAILED` warning. To upgrade, move the suggestion into the handler that meets the failure. `Failed` gains a fourth type parameter for its suggestion.
