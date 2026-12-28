---
"@aclx/core": patch
---

`self auth login`, `self auth finish`, `self auth logout` and the renewal of a token no longer end in `INTERNAL` when the other side drops a connection right after it was made. This happened on macOS with Node 24 before 24.23 and with early versions of Node 26, for example when two `self auth finish` ran at once. An unreachable sign-in server is `UNAVAILABLE` again, and a `finish` whose port another program holds says so.

With `NODE_USE_ENV_PROXY=1`, the sign-in also ends in time, with `--timeout` or by its own limit, when a proxy never answers. Before, the process stayed alive until the proxy closed the connection. Without that variable, the sign-in used no proxy.
