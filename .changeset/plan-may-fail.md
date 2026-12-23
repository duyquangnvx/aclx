---
"@aclx/core": minor
---

A command's `plan` may now return `fail()` with a code that the command or the Dependencies factory declares, with the same options as in `run` except that the only `outcome` is `not_applied`. The failure is written as any other, with `--dry-run` and in a real run, where it ends the Run before `run` is called. A `plan` that had to look something up used to have no way to report `NOT_FOUND`: returning `fail()` or throwing gave `INTERNAL`.
