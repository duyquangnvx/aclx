---
"@aclx/core": patch
---

`testCli` fails a Run only for what the handler and the code it calls print. It also took the output of the test runner for that, when it was written while a handler worked. With `node --test`, whose report goes to stdout, a Run then failed with `INTERNAL` and `Stray output`, and other tests were missing from the report.
