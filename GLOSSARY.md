# acli

A TypeScript framework for CLIs that agents call through a shell. This glossary holds the language shared by the framework, the CLIs built on it, and the agents that call them.

## Language

### Output

**Envelope**:
The JSON document a command writes for one invocation, discriminated by `ok`: the declared result under `data` (or the dry-run `plan`), framework metadata under `meta`, or the failure under `error`.
_Avoid_: response, wrapper, payload

**Payload**:
The command's result itself without an Envelope, as written by `--value` (a scalar) or `--output` (file content or a collection).
_Avoid_: raw output, body

**Delivery mode**:
How a command's declared result reaches the caller (inline, file, stream), chosen by the declaration and the caller's flags, never by the size of the data.
_Avoid_: output mode, format (format is the encoding, such as JSON)

### Execution

**Effect**:
What a command does to the state the caller's domain can observe: `read` changes nothing, `write` creates or changes something, `destructive` removes or overwrites something that cannot be restored. Files, caches and credentials the framework manages on the command's behalf are not part of the effect.
_Avoid_: side effect (too broad), mutation

**Idempotency**:
Whether repeating a command with the same intent is safe: `natural` (the command is idempotent by itself), `keyed` (safe only when the caller repeats the same idempotency key), or `none` (the caller must check state before repeating). A `read` command is always `natural`.
_Avoid_: retryable

**Idempotency key**:
A value the caller chooses for one intent to run a command and passes again on every retry of that intent; two independent intents use two keys.
_Avoid_: request id, operation id

**Confirmation**:
An explicit statement from the caller that it means to run a command whose declaration requires it; it records intent, not authorization.
_Avoid_: approval (reserved for an external party verifying the action), consent
