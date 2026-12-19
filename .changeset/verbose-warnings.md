---
"@aclx/core": minor
---

`--verbose` now does one thing: when a Run prints no Envelope (`--value`, `--output -`), it writes each warning (`APP_WARNING`, `CLEANUP_FAILED`, `DISPOSE_FAILED`, `NEXT_FAILED`) on stderr as one JSON line `{ "warning": { code, message } }`. Without `--verbose` those warnings are not printed, and stderr stays empty.
