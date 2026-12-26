# An app declares its Settings, and the framework reads them for the Dependencies factory

An app declares its Settings on `defineCli({ settings })` as a shape of scalar Zod schemas, as it declares input. The framework reads each one from an environment variable, or takes the schema's default, checks them all just before the Dependencies factory, and hands the factory typed values. Before this, each app read, checked and worded its environment by hand, so an agent had to learn every CLI anew, and learned of a missing variable only from the message the app chose.

## The rules, and what each rests on

- **One rule turns a key into its variable**: `timeoutMs` of the CLI `podyard` is `PODYARD_TIMEOUT_MS`. The text is converted as the value of a flag is ([ADR 0006](0006-each-field-has-one-argv-form-and-sources-never-override.md)), by the same code. _aclx choice_: a developer learns one way to declare a value, and `--context` can list the variables without asking the app.
- **An empty variable counts as unset.** _Guidance_: the [XDG Base Directory Specification](https://specifications.freedesktop.org/basedir/latest/) has it so for its own variables, and core already did for `<BIN>_WORKSPACE`, `<BIN>_CONFIG_DIR` and `<BIN>_CACHE_DIR`.
- **A Setting has no flag and never fills an input field.** _aclx choice_: a value that a call may change is input, and has one argv form there.
- **Only the factory receives Settings.** _aclx choice_: a handler works through its Dependencies, which a test replaces, and a second way to reach the configuration would let it bypass them.
- **A Setting that is missing or wrong fails the Run with `USER_ACTION_REQUIRED` and `not_started`**, naming every such variable at once and what it should hold. _aclx choice_: the caller of a CLI is an agent, and the environment belongs to the person, so `INVALID_INPUT`, whose advice is to correct the call, would send the agent the wrong way.
- **A Setting is not secret.** The framework may show it, so a token does not belong there. _Guidance_: [clig.dev](https://clig.dev/#environment-variables) advises against secrets in variables at all.

## Considered Options

- A `parseEnv(schema)` helper that the factory calls: no new declaration, but `--context` could list no variable without running the factory, and each app would still choose its own names and Error code.
- A variable name chosen for each Setting: fits an existing CLI, but a second name to look up for each value, and a collision with the framework's own variables that no rule prevents.
- Checking the Settings when the Run starts: it would hide an `INVALID_INPUT` that the agent can correct itself behind a failure that needs a person.
- Checking only the Settings the factory reads, through lazy getters: a failure would come up inside the handler, after something may have changed, and never name two problems together.
- One message for each Setting, written by the app: the schema's `.describe()` already says what the value is, and serves `--context` too.
- Running a test's replacement factory without the Settings: a test would need no variables, but the replacement has the type of the real factory, which promises them.

## Consequences

- `defineCli` refuses, in the types and at runtime, the keys `token`, `profile`, `workspace`, `configDir` and `cacheDir`, whose variables the framework owns, every key whose flag is a Reserved name ([ADR 0007](0007-framework-flags-share-the-namespace-through-a-closed-reserved-list.md)), a key that ADR 0006 refuses as input, and a schema that takes no single text, number or boolean.
- The factory's parameter is `HostView<typeof settings>` ([ADR 0019](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md)). `Cli` has the shape as a type parameter, so `testCli` accepts the real factory in place of itself.
- The Settings are checked after Binding and the Confirmation, with `--dry-run` too, and also when the CLI has no factory or a test replaces it. A command under `self` and a Discovery flag never read them.
- `--schema` lists `USER_ACTION_REQUIRED` for every command of an app with Settings, and `--context` lists the variables under `environment` ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)).
- A schema that throws ends the Run in `INTERNAL`, as one of an input field does.
