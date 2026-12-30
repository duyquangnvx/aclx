---
"@aclx/core": patch
---

A Run that is stopped by `--timeout`, Ctrl+C or SIGTERM while its handler reads stdin ends its process at once. A handler that followed `signal` got its Envelope out, and the process then stayed until stdin was closed. `bytes()` and `text()` of a file on stdin now reject when the Run is stopped, so a handler that waits only for them need not follow `signal`.
