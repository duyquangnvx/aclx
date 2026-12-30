---
"@aclx/core": patch
---

An unknown flag names the closest one the command takes: `Unknown flag '--staus'; did you mean '--status'?`. A misspelt Secret field is answered with the flag that reads it from a file, and the name of an argument with that argument. `--yes` is never suggested, since a guess must not confirm a command. A name that shares too little with the one that was typed is no longer suggested, for commands and `--fields` too, so `go` does not suggest `get`. Names that are equally close come in the order in which the CLI declares them, no longer by the alphabet.
