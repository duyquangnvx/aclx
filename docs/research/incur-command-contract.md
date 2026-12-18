# Incur and similar frameworks: command and data contract

Question ([duyquangnvx/issues#804](https://github.com/duyquangnvx/issues/issues/804)): what do Incur and Google Workspace CLI offer as a command and data contract, and what should `acli` copy, avoid, or add?

Sources were read on 2026-12-18. Incur is pinned to commit [`277215b`](https://github.com/wevm/incur/tree/277215b4211daa2ad88aec179ea164b380e1a256) of `wevm/incur`, and the community `gws` to commit [`a03c82b`](https://github.com/googleworkspace/cli/tree/a03c82b813732736e64d62910fd98f48b01a40c7) of `googleworkspace/cli`. Nothing was installed or run. Every behaviour below comes from reading the source or the docs.

Link shorthands: `I/` stands for `https://github.com/wevm/incur/blob/277215b4211daa2ad88aec179ea164b380e1a256/`, and `G/` for `https://github.com/googleworkspace/cli/blob/a03c82b813732736e64d62910fd98f48b01a40c7/`.

## Summary

- Incur is a close match for the `acli` idea. A command is declared as Zod `args`, `options`, `env` and `output`. One definition drives argv parsing, help, `--schema`, `--llms`, generated skills, an MCP server and an HTTP API.
- The contract is weaker than it looks:
  - the `output` schema is never checked at runtime;
  - the default output has no envelope;
  - errors go to stdout and exit 1;
  - parse errors come out as `UNKNOWN`;
  - nested objects cannot be passed as flags;
  - side effects are a single `destructive` boolean, plus MCP hints that only MCP reads.
- The community `gws` fixes some of these: an exit code per error class, every result and error as JSON, and `gws schema <service.resource.method>`. Google's official `gwscli` adds a `readOnlyHint` per command and a `gwscli commands` listing meant for an external approval system.
- Gaps `acli` can fill:
  1. a stable versioned envelope on every path;
  2. typed error classes mapped to exit codes;
  3. effects declared and enforced (including `--dry-run`);
  4. runtime output validation;
  5. rich value types such as `t.image()` and files;
  6. a clear rule for nested and complex inputs.

## Incur

### Command definition API

- `Cli.create(name, def)` makes either a single-command CLI (pass `run`) or a root. `.command(name, def)` registers leaves. `.command(cli)` mounts another `Cli` as a group. `.fs()` loads commands from files, and `.serve()` runs the CLI ([README Usage](I/README.md)).
- Command definition fields ([`CommandDefinition` in Cli.ts](I/src/Cli.ts#L4302)):
  - schemas: `args`, `options`, `env`, `output`;
  - help and docs: `description`, `alias`, `aliases`, `examples` (typed against args and options), `hint`, `usage`;
  - behaviour: `destructive`, `format`, `outputPolicy`, `render`, `middleware`;
  - MCP: `mcp` (`false`, or `{ annotations, title, headers, app, … }`).
- `run(c)` gets typed `c.args`, `c.options`, `c.env`, `c.var`, `c.agent`, `c.name`, `c.ok()`, `c.error()` and `c.elicit()`. It returns the data, `c.ok(data, { cta })` or `c.error({ code, message, hint, retryable, exitCode, cta })`. `async *run` streams chunks ([README Streaming](I/README.md), [Inferred types](I/README.md)).
- Other ways to build commands:
  - `fetch: app.fetch` mounts any Fetch handler as a curl-style gateway;
  - `openapi: spec` generates typed subcommands from an OpenAPI spec;
  - `mcp: '<url>'` turns a remote MCP server's tools into subcommands ([README Mount APIs](I/README.md)).

### Zod schema to positionals and flags

All of this is in [`Parser.ts`](I/src/Parser.ts).

| Concern | Behaviour | Source |
| --- | --- | --- |
| Positionals | `args` keys are assigned in schema key order. A missing optional key stays `undefined`. Extra tokens throw `Unexpected argument`. | [L130–147](I/src/Parser.ts#L130-L147) |
| Variadic | A `z.array` arg collects the remaining positionals, and must be the last key. | [L130–142](I/src/Parser.ts#L130-L142) |
| Naming | Schema keys are camelCase. `--save-dev` and `--saveDev` both resolve. Help prints kebab-case. | [L199–221](I/src/Parser.ts#L199-L221), [Help.ts L312](I/src/Help.ts#L312) |
| Booleans | `--flag` sets true and `--no-flag` sets false. `--flag=true` works. A spaced `true` or `false` after a flag counts as its value only when no positional slot is left. | [L24–36, L115–128](I/src/Parser.ts#L115-L128) |
| Arrays | Repeat the flag: `--label a --label b`. There is no comma splitting. | [L305–322](I/src/Parser.ts#L305-L322) |
| Counts | `.meta({ count: true })` makes `-vvv` produce 3. | [L289–295](I/src/Parser.ts#L289-L295) |
| Short aliases | `alias: { saveDev: 'D' }`. Aliases stack (`-abc`), and only the last one may take a value. | [L78–108](I/src/Parser.ts#L78-L108) |
| Coercion | Numbers become `Number(s)`, booleans become `s === 'true'`, and the result then goes through `schema.parse`. Env vars also accept `1` as true. | [L373–397](I/src/Parser.ts#L373-L397) |
| Nested objects | Not supported as flags. There is no dot notation and no JSON-string parsing, so an object option gets the raw string and fails validation. Nested input is only possible through MCP or HTTP JSON bodies and config files. | read of [`parse`](I/src/Parser.ts#L8-L164) |
| Precedence | argv, then the config file, then Zod defaults. Config sets only `options`. | [README Config file](I/README.md) |
| Validation errors | A `ZodError` becomes a `ValidationError` with `fieldErrors[]` of `{ code, missing, path, expected, received, message }`. | [L324–344](I/src/Parser.ts#L324-L344), [Errors.ts](I/src/Errors.ts) |

### Output envelope and formats

- Formats are `toon` (the default), `json`, `yaml`, `md` and `jsonl`. `--json` is short for `--format json` ([README TOON output](I/README.md)).
- By default only the data is printed, with no envelope. If there are CTAs, they are merged in as a sibling `cta` key. Data that is not a plain object is wrapped as `{ data, cta }` ([`write()` in Cli.ts L1854–1920](I/src/Cli.ts#L1854-L1920)). So the shape of stdout depends on whether the command returned a CTA.
- `--full-output` prints the envelope `{ ok, data | error, meta: { command, duration, cta?, nextOffset? } }`. The HTTP transport always uses this envelope ([README Serve CLIs as APIs](I/README.md)).
- Human mode (a TTY with no explicit format) calls `render(data)` if one is defined. Otherwise it prints TOON, then a `Next:` block of CTAs. `outputPolicy: 'agent-only'` hides the data in a TTY.
- Output controls:
  - `--filter-output a.b,c[0,2]` keeps only the named paths;
  - `--token-limit` and `--token-offset` page the output, and the next offset is reported in `meta.nextOffset`;
  - `--token-count` prints only the token count ([README](I/README.md)).
- Streaming: `--format jsonl` writes `{"type":"chunk","data":…}` lines, and HTTP serves NDJSON.
- The `output` schema is used for type inference, `--schema`, `--llms` and the MCP `outputSchema`. Neither `Cli.ts` nor `internal/command.ts` validates returned data against it at runtime: the only `output` uses are in JSON Schema generation ([Cli.ts L1754](I/src/Cli.ts#L1754)).

### Error shape and exit codes

- The error body is `{ code, message, hint?, retryable?, fieldErrors? }`. It is built in [`Command.failure` and `fromError`](I/src/internal/command.ts#L234-L262), and `IncurError` carries `code`, `hint`, `retryable`, `exitCode` and `cta` ([Errors.ts](I/src/Errors.ts)).
- Built-in codes are `VALIDATION_ERROR`, `COMMAND_NOT_FOUND`, `UNKNOWN`, `ELICITATION_UNSUPPORTED` and `INPUT_REQUIRED`.
- Parse errors are reported as `UNKNOWN`, because `reportError` maps only `ValidationError` to a specific code. A `ParseError` such as `Unknown flag: --x` falls through to `UNKNOWN`, both before resolution ([Cli.ts L1021–1031](I/src/Cli.ts#L1021-L1031)) and inside command execution ([`fromError`](I/src/internal/command.ts#L250-L262)).
- The exit code is `failure.exitCode ?? 1`, so it is always 1 unless the command sets its own. There are no per-class codes ([Cli.ts L1923–1935](I/src/Cli.ts#L1923-L1935)).
- Errors are written to stdout with the same writer as data: `writeln`, which calls `stdout` ([Cli.ts L847, L861](I/src/Cli.ts#L847)). Only deprecation warnings use stderr.
- An unknown command produces `COMMAND_NOT_FOUND` with "Did you mean 'x'?" and a CTA that is the corrected argv plus `--help` ([Cli.ts L1937–1975](I/src/Cli.ts#L1937-L1975)).
- On a failed MCP call, `_meta.error` carries `code`, `retryable` and `exitCode`. HTTP returns 400 for validation errors and 500 otherwise ([README Call-to-actions](I/README.md), [Cli.ts L2731](I/src/Cli.ts#L2731)).

### Agent discovery

- `--help` is generated from the schemas. It lists Arguments, Options with defaults and `[deprecated]`, Examples, the hint, built-in commands and global options ([Help.ts](I/src/Help.ts)).
- `--schema` prints the JSON Schema of `args`, `options`, `env` and `output` for one command, in any format ([README Command schema](I/README.md), [Schema.ts](I/src/Schema.ts), which uses `z.toJSONSchema` with `io: 'output'` and maps bigint and date to string).
- `--llms` prints an index of command names and descriptions as Markdown. With `--format json` it is `{ version: 'incur.v1', commands: [{name, description}] }`.
- `--llms-full` adds each command's `schema: {args, env, options, output}` and its examples. Both can be scoped to a group with `cli <group> --llms` ([Cli.ts L1169–1230, L3953–4070](I/src/Cli.ts#L3953-L4070)).
- `skills add` generates `SKILL.md` files split by command group and syncs them into agent folders. `sync.suggestions` adds example prompts. A served CLI also publishes skills at `/.well-known/agent-skills/index.json` ([README Agent discovery](I/README.md), [Skill.ts](I/src/Skill.ts)).
- MCP:
  - `--mcp` runs a stdio server, and `mcp add` registers it with agents. `cli.fetch` also serves MCP at `/mcp`.
  - Discovery is progressive by default. A client searches with `search_tools`, inspects one tool with `get_tool_details`, then calls it through `call_read_tool` or `call_write_tool` ([README MCP over HTTP](I/README.md), [Mcp.ts L960–1067](I/src/Mcp.ts#L960-L1067)).
- `cli.fetch` exposes commands over HTTP: `GET /users/42` maps to `users 42`, and query or body values map to options. It also serves OpenAPI at `/openapi.json`.
- Shell completions are dynamic and include enum values.
- Incur claims a session costs about 3× fewer tokens than MCP plus JSON. That figure is the project's own model, not an independent measurement ([README Session savings](I/README.md)).

### Next-command suggestions (CTA)

- `c.ok(data, { cta: { commands: [...] } })` or `c.error({ ..., cta })` attaches suggestions. Each entry is a string or `{ command, args, options, description }`, and command names are type-checked against the registered commands ([README Call-to-actions](I/README.md), [internal/cta.ts](I/src/internal/cta.ts)).
- Suggestions are rendered as a `Next:` block for humans, as a `cta` key in machine output, and in `meta.cta` with `--full-output`. The framework adds its own CTAs for typos and update notices.

### Side-effect annotations

- `destructive: true` only appends "Confirm with the user before executing this destructive command." to the hint in generated skills ([Cli.ts L46, L4144–4156](I/src/Cli.ts#L4144-L4156)).
- `mcp.annotations` passes the MCP `ToolAnnotations` fields (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) through to MCP clients ([Mcp.ts L824–836](I/src/Mcp.ts#L824-L836)).
- The progressive MCP gate is the only enforcement:
  - `call_read_tool` refuses a tool unless `readOnlyHint === true`;
  - `call_write_tool` refuses tools that are read-only;
  - an unannotated tool counts as a write ([Mcp.ts L1010–1043](I/src/Mcp.ts#L1010-L1043)).
- On the CLI path, effects are not checked at all. There is no `--dry-run`, and nothing in `--help`, `--schema` or `--llms` JSON shows whether a command reads or writes.
- For OpenAPI-generated commands, MCP annotations come from the HTTP method ([Openapi.ts L502](I/src/Openapi.ts#L502)). When Incur serves its own OpenAPI spec, it infers the HTTP method from the command's name ("read-like" becomes GET) ([README OpenAPI](I/README.md)).

## Google Workspace CLI

There are two tools with similar names:

- **`gws`** is the community CLI in Rust. Its README now points to the official tool and says it "keeps working" ([README L9–14](G/README.md)).
- **`gwscli`** is Google's official agent CLI. It builds commands at runtime from Workspace MCP endpoints ([developers.google.com guide](https://developers.google.com/workspace/guides/workspace-cli)).

The design conversation credits "Google Workspace CLI" with schema inspection, a read/write split and discovery by level. `gws` has the schema inspection and `gwscli` has the read/write split. Discovery by level works through per-service `--help` in both.

How `gws` works:

- It reads Google's Discovery documents at runtime, caches them for 24 hours and builds a clap command tree from them ([README Architecture](G/README.md)). Inputs are JSON blobs (`--params '{…}'` and `--json '{…}'`), so nested input is never a problem. Other flags are `--dry-run`, `--page-all` (NDJSON) and `--upload`.
- `gws schema drive.files.list` prints `{ httpMethod, path, description, parameters{type, required, location, enum, repeated, …}, parameterOrder, scopes, requestBody{schemaRef, schema}, response{schemaRef, schema} }`. `gws schema drive.File` prints a single type, and refs can be resolved recursively ([schema.rs L34–190](G/crates/google-workspace-cli/src/schema.rs#L34-L190)).
- Every result and every error is JSON on stdout. An error is `{ "error": { code, message, reason, enable_url? } }`, with `reason` one of `validationError`, `authError`, `discoveryError` or the API's own reason ([google-workspace/src/error.rs L67–110](G/crates/google-workspace/src/error.rs#L67-L110)). A colored label and hint also go to stderr when it is a TTY ([cli error.rs L57–95](G/crates/google-workspace-cli/src/error.rs#L57-L95)).
- Exit codes: 0 for success, 1 for API errors, 2 for auth, 3 for validation, 4 for discovery and 5 for internal errors. They are documented in `--help` from one constant table ([README Exit Codes](G/README.md), [error.rs L24–46](G/crates/google-workspace-cli/src/error.rs#L24-L46)).
- It ships 100+ hand-written `SKILL.md` files. `+helper` commands sit beside the generated ones, and the `+` prefix keeps their names from colliding.

How `gwscli` works ([guide](https://developers.google.com/workspace/guides/workspace-cli)):

- Syntax is `gwscli <service> <action> [flags]`.
- `--schema` prints a command's output JSON Schema without running it. `--show-scopes` adds the minimal OAuth scopes to help.
- Each command reports a `readOnlyHint` under "Tool Annotations" in `--help`. In the guide's words, "a command reads when `readOnlyHint` is `true` and writes otherwise."
- `gwscli commands [svc…]` lists every command with its annotations as JSON, "for an external approval system". It exits non-zero and fills `unavailableServices` when a listing is partial.
- `gwscli skills install --dir <path>` installs the skills.
- The docs warn that schemas "might change without backward compatibility", because commands come from live MCP tool definitions.

## What acli should copy

1. **One declaration drives every surface.** Argv parsing, help, `--schema`, an `--llms` index with full detail on demand, skills and MCP all come from the same Zod declaration (Incur). Index first, then detail per group: this progressive discovery is the right default for token cost.
2. **Zod-to-argv rules.** Positionals in key order, the last array as variadic, camelCase keys accepted as kebab flags, `--no-x`, repeated flags for arrays, typed `examples`, and `.meta({ deprecated })` (Incur).
3. **The error body.** `{ code, message, hint, retryable, fieldErrors[{path, expected, received, missing}] }`, a "did you mean" on unknown commands, and the correcting command offered as a suggestion (Incur).
4. **Typed next-command suggestions** on both success and error (Incur CTA).
5. **Exit codes per error class, documented in `--help` from one constant table** (`gws`).
6. **A per-command read/write annotation, listed as JSON for an approval layer** (`gwscli commands`). `--dry-run` comes from `gws`.
7. **Output shaping for agents:** `--filter-output` and token-based paging that reports the next offset (Incur).

## What to avoid

1. **Output whose shape changes with the data.** Incur's default output has no envelope, merges `cta` in as a sibling key, and wraps non-objects in `{ data, cta }`. An agent cannot parse it without knowing the case. Use one envelope with a version on every path.
2. **Errors on stdout with exit code 1** and no way to tell success from failure except by inspecting the shape (Incur default).
3. **Parse errors reported as `UNKNOWN`** (Incur). Unknown flags and missing values are exactly the errors an agent can fix, so they need their own code and suggestions.
4. **An `output` schema that is declared but never enforced** (Incur). Agents will trust the contract, so it has to hold.
5. **Side-effect metadata that only one transport reads** (Incur's MCP-only hints), or a write status guessed from the command name (Incur's OpenAPI method inference).
6. **TOON as the default when the reader is not a TTY.** It saves tokens, but agents and `jq` know JSON. Make TOON something a caller opts into.
7. **Commands built at runtime from a remote schema with no compatibility promise** (`gwscli`'s own warning). `acli` contracts should be static and versioned.
8. **Too large a surface** (Incur also covers HTTP serving, OpenAPI, MCP sources, binaries, updates and middleware). Keep the core to the command contract.

## Gaps acli would fill

1. **A stable envelope** `{ ok, data | error, meta }` on every transport, with a schema version, specified once and validated in tests.
2. **Typed error classes** (usage, validation, not-found, auth, conflict, external, internal), each mapped to an exit code and `retryable`, with the parse stage covered too.
3. **Declared effects** such as `effects: { reads, writes, destructive, idempotent, external }`. They would show in `--help`, `--schema` and `--llms`, drive `--dry-run` or `--yes` confirmation on the CLI itself, and map to MCP annotations.
4. **Output validated at runtime** against the declared schema (always in dev, configurable in prod), so `--schema` stays honest.
5. **Rich value types** (`t.image()`, `t.file()`, paths, URLs, durations) that describe where values come from and how they are encoded, such as path versus stdin versus base64, and the MIME type. Neither framework has these.
6. **A rule for nested and complex input.** For example, a JSON value for an object flag, `--input @file.json` or stdin for the whole input object, or dot-paths. `gws` solves this with `--json` and `--params` blobs, and Incur leaves it unsolved on the CLI path.
7. **A self-describing contract version** in `--schema` and `--llms`. Incur's `incur.v1` covers the manifest only, so add one per command or per CLI version, so agents can cache what they learn.
