# Each field has one argv form, and input sources never override each other

A command's input shape binds to the shell by fixed rules: a key `dueDate` becomes `--due-date` and cannot be renamed; a field the developer lists in `cli.positional` is positional only, with no flag; a field whose wire type is not a scalar or an array of scalars takes its flag's value as JSON text; and `--input` takes only a path or `-`, never inline JSON. When two sources name the same field (`--input` and a flag, `--x` and `--x-file`, a single-value flag given twice), the call fails instead of one silently winning, and stdin is read only when exactly one argument names `-`. An agent then never has to guess which form a field takes or which value the framework chose, which matters most for destructive commands, where a silent override acts on a value the caller did not mean.

## Considered Options

- A positional field also accepted as a flag: friendlier, but two forms for one field, and a conflict rule to explain.
- Inline JSON for `--input` when the value starts with `{`, or a separate `--input-file`: a heuristic, or two flags for one job; a heredoc (`--input - <<'EOF'`) passes inline JSON without escaping problems.
- Dotted flags for nested objects (`--filter.status open`): no JSON to write, but a flag surface that grows with the schema.
- A `--<field>-file` for every string field: no declaration needed, but the surface doubles and names collide; it is opt-in through `cli.file` instead, and the handler still receives a string.
- Last-flag-wins and `--input` merged under flags: common in CLIs, but the value used is not the one every reader of the command line would pick.

## Consequences

- The framework converts argv strings to each field's wire type before Zod parses, so the same schema serves argv and the Input document, and Zod stays free of `z.coerce`.
- `null` and empty arrays can be passed only through the Input document.
- The binding is checked twice: rules that are cheap for TypeScript (keys exist, positionals are scalar fields with only the last an array, `cli.file` names string fields, aliases are one letter) fail at type-check time; every rule, plus flag-name and alias collisions, fails at `defineCommand`.
- `--schema` shows the binding as vendor keywords on each property of the Input document's JSON Schema, not as a separate section.
- A boolean field takes `--x`, `--no-x` or `--x=true|false`, never `--x false`. Framework flags have no `--no-` form.
- A value-taking flag always consumes the next token, even one starting with `-`; `--flag=value` and `--` always work; aliases are single letters and never bundle. The one exception is a token equal to a Discovery flag (`--help`, `--schema`, `--context`, `--version`) before `--`: it is always the Discovery flag, because the fast path ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)) sees it before any command is loaded to say which flags take a value. `--` likewise always ends the flags, so a value-taking flag right before it fails as missing its value, and Binding and the fast path never read the same argv two ways. `--title=--context` and `--title=--` pass them as values.
- A key becomes its flag by one rule, each capital letter turning into `-` and its lower case, applied identically by the types and at runtime; a key with two capitals in a row, `_` or `-` is rejected at type-check time and at `defineCommand`, so `userId` is written instead of `userID` (`user-i-d`). A rule for acronym runs was rejected because its template-literal type is hard to keep equal to the runtime and costly to type-check.
- A Setting is no input source: it never fills an input field and has no flag, so no value of a call comes from the environment ([ADR 0021](0021-an-app-declares-its-settings-and-the-framework-reads-them.md)). Its key follows the same rule and its text the same conversion, which both use from one place.
- These rules bind input fields only. The Framework flag `--fields` takes a comma-separated list (`--fields id,title`), because its values are a closed set of field names that never contain a comma.
