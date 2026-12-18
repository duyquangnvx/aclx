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
