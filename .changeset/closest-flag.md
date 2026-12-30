---
"@aclx/core": patch
---

An unknown flag names the closest one the command takes: `Unknown flag '--staus'; did you mean '--status'?`. A misspelt Secret field is answered with the flag that reads it from a file. A name that shares too little with the one that was typed is no longer suggested, for commands and `--fields` too, so `go` does not suggest `get`.
