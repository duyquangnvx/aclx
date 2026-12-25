---
"@aclx/core": minor
---

A command whose work goes on elsewhere, such as a job that a service has only accepted, can now say how to ask about it. Return `pending(data, next("job get", { id }))` from `run`, and the Envelope of the success holds that command under `next`: the Bash line, the `argv` and, when needed, the `stdin`. Every other success has no `next`.

`pending` takes the data of any output except a Collection. The type `Pending` names what it returns, and a typed run of `testCli` can read `next`.

A suggested command whose input schema throws while the framework checks it is now dropped with a `NEXT_FAILED` warning that says so, in a failure too. Before, the Run ended without an Envelope.
