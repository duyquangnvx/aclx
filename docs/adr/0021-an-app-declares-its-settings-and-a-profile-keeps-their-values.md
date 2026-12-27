# An app declares its Settings, and a Profile keeps their values under a name the caller gives

An app declares its Settings on `defineCli({ settings })` as a shape of scalar Zod schemas, as it declares input. The framework takes each one from an environment variable, else from the Profile of the Run, else from the schema's default, checks them all just before the Dependencies factory, and hands the factory typed values. Before this, each app read, checked and worded its environment by hand, so an agent had to learn every CLI anew, and learned of a missing variable only from the message the app chose.

A person who uses two servers keeps the values for each in a Profile. A caller names one on each call, and every Envelope says which one was used. There is no current Profile that a command switches.

## Settings

- **One rule turns a key into its variable**: `timeoutMs` of the CLI `podyard` is `PODYARD_TIMEOUT_MS`. The text is converted as the value of a flag is ([ADR 0006](0006-each-field-has-one-argv-form-and-sources-never-override.md)), by the same code. _aclx choice_: a developer learns one way to declare a value, and `--context` can list the variables without asking the app.
- **An empty variable counts as unset.** _Guidance_: the [XDG Base Directory Specification](https://specifications.freedesktop.org/basedir/latest/) has it so for its own variables, and core already did for `<BIN>_WORKSPACE`, `<BIN>_CONFIG_DIR` and `<BIN>_CACHE_DIR`.
- **A Setting has no flag and never fills an input field.** _aclx choice_: a value that a call may change is input, and has one argv form there.
- **Only the factory receives Settings.** _aclx choice_: a handler works through its Dependencies, which a test replaces, and a second way to reach the configuration would let it bypass them.
- **A Setting that is missing or wrong fails the Run with `USER_ACTION_REQUIRED` and `not_started`**, naming every such Setting at once, the variable or the Profile it comes from, what it should hold, and `self profile set`. _aclx choice_: the caller of a CLI is an agent, and the environment belongs to the person, so `INVALID_INPUT`, whose advice is to correct the call, would send the agent the wrong way.
- **A Setting is not secret.** The framework may show it, so a token does not belong there, and a Profile keeps the values as plain text. _Guidance_: [clig.dev](https://clig.dev/#environment-variables) advises against secrets in variables at all.

## Profiles

- **There is no machine-wide current Profile.** _aclx choice_, against `gh auth switch` and `kubectl config use-context`. Several agents and terminals share one machine, and a switch in one changes what the others act on. A maintainer of `gh` describes how [parallel terminals and scripts interfere through it](https://github.com/cli/cli/issues/15245), and at balena a tool fell back to a current context that [pointed at production](https://status.balena.io/incidents/7r5xll41mrdq). The cost is a flag on each call, or a variable for each session.
- **The Profile of a Run is the one that `--profile` names, else `<BIN>_PROFILE`, else the Project Profile, else the only one there is.** A Run that a token in the environment signs in uses none ([ADR 0022](0022-an-apps-commands-need-a-sign-in-that-the-framework-checks.md)). The order of flag and variable is _guidance_ ([clig.dev](https://clig.dev/#configuration)); taking the only one is an _aclx choice_, since it leaves nothing to guess. Several without a choice are `AMBIGUOUS` with the names as candidates. A name that does not exist is `NOT_FOUND`, and the message says where the name came from.
- **A variable wins over the value in the Profile.** _Guidance_: clig.dev puts the environment above the user's configuration.
- **One name stands for the server and all that goes with it.** _Common pattern, contested_: `aws` and `databricks` do this, while `kubectl`, `docker` and `gh` keep server and account on separate axes. With one name, a server and an account that do not belong together cannot be combined.
- **`meta.profile` names the Profile in every Envelope of a CLI with Settings**, and is `null` when none was used or the Run failed before one was chosen. `CONFIRMATION_REQUIRED` names it in its message too. _aclx choice_. The known weakness: on a write that needs no Confirmation the caller sees it only afterwards.
- **Only `self profile set` creates a Profile**, and `self auth login` when there is none at all ([ADR 0022](0022-an-apps-commands-need-a-sign-in-that-the-framework-checks.md)), so a mistyped name never starts a new one. `set`, `bind` and `delete` name theirs as an argument and refuse `--profile`. _aclx choice_.
- **`self profile show` reports what the code for a Run decides**, the Profile and the source of each value. _aclx choice_: a display built apart from it goes wrong, as in [aws-cli#9856](https://github.com/aws/aws-cli/issues/9856). When no Profile can be chosen it says so and does not fail, because it is the command to find out why. This holds for a name that `--profile` gives and that does not exist, too.
- **A name has only lower-case letters, digits and `-`.** _aclx choice_: it is a file name, where two names that differ in case could be one file, and it needs no quotes in a shell.
- **Each Profile is one file, `profiles/<name>.json` in the configuration directory.** _aclx choice_: a broken file stops only the Runs that need it, and a change to one Profile cannot lose a change to another. It is written beside its place and renamed over it, so a reader never finds half of it. The directory is the one of the XDG Base Directory Specification, with the mode 0700 that it asks for, and a file has 0600.
- **A file that cannot be read or does not fit its schema is `USER_ACTION_REQUIRED` with its path**, and `set` does not replace it. _aclx choice_: it may be the only copy of what the person wrote. `delete` does take it away, which is what its caller asked for.

## Project Profiles

A person ties a project to a Profile with `self profile bind`, and an agent that works there needs no `--profile`.

- **No configuration file in a project is ever read**, neither for a Setting nor for a Profile. _aclx choice_, against [clig.dev](https://clig.dev/#configuration), which has a project level. A repository is written by others, and one that names the server receives the person's token, as in [CVE-2026-21852](https://www.cve.org/CVERecord?id=CVE-2026-21852) and [CVE-2026-50017](https://www.cve.org/CVERecord?id=CVE-2026-50017). Asking for trust first helps nobody when no person is there.
- **The choice is kept in the person's configuration directory, under the path of the project's root**, and holds only the name of a Profile. _Common pattern_: [`wrangler`](https://developers.cloudflare.com/workers/wrangler/profiles/) keeps the profile of a directory on the user's side too. The cost: a project that moves, or a new worktree, needs `bind` again.
- **The root is found by the rule for the Workspace** ([ADR 0003](0003-one-project-workspace-owned-by-core.md)), `<BIN>_WORKSPACE` included, from the real path of the working directory. _aclx choice_: Windows writes one directory in several cases, with short names and through junctions, and a project that is missed because of that would silently act on another Profile. The Workspace itself keeps the path as the caller wrote it. The two differ only where a junction leads into a project.
- **Each project is one file in `projects/`, named by a hash of its root.** _aclx choice_, for the reasons a Profile is a file of its own. A path does not fit into a file name.
- **`self profile delete` leaves the Project Profiles that name the Profile, and says how many there are.** _aclx choice_: a person chose a Profile for that project, and none of the others is that choice. A Run there is `NOT_FOUND` with the `outcome` `not_started`, also when only one other Profile is left or none, and the message names `bind` and `unbind`. `self profile show` reports the same problem, and `self auth login` neither creates `default` there nor signs in to another Profile.
- **`delete` signs out first and removes the Profile last.** _aclx choice_: when the second step fails, the Profile is still there without its Sign-in, and the command can be repeated. The Project Profiles are only counted, after both.
- **A file that cannot be read stops the Runs of its project, and nothing else.** _aclx choice_: a Run that skipped it could act on the only Profile instead. `--profile` and the variable go past it, and `unbind` takes it away. `delete` counts without it and says so in the warning `PROJECT_PROFILE_UNREADABLE`.

## Considered Options

- A `parseEnv(schema)` helper that the factory calls: no new declaration, but `--context` could list no variable without running the factory, and each app would still choose its own names and Error code.
- A variable name chosen for each Setting: fits an existing CLI, but a second name to look up for each value, and a collision with the framework's own variables that no rule prevents.
- Checking the Settings when the Run starts: it would hide an `INVALID_INPUT` that the agent can correct itself behind a failure that needs a person.
- Checking only the Settings the factory reads, through lazy getters: a failure would come up inside the handler, after something may have changed, and never name two problems together.
- One file for all Profiles: a single place to look at, but one mistake in it stops every Run, and two processes that change different Profiles overwrite each other.
- A default Profile that a command sets: fewer flags, but it is the current Profile under another name.
- A file in the project that names only the Profile: it could not name a server, but it could still move an agent from the staging account to the live one, and the names of Profiles are each person's own.
- `self profile delete` that removes the Project Profiles too: nothing is left behind, but a Run in such a project then silently acts on the only Profile there is, which can be the live account in place of the staging one.
- Refusing `delete` while a project names the Profile: nothing breaks later, but the person would have to go to each project first, and one that was deleted cannot be unbound.
- Choosing the Profile after the Confirmation: `CONFIRMATION_REQUIRED` could then not name it.
- One message for each Setting, written by the app: the schema's `.describe()` already says what the value is, and serves `--context` too.
- Running a test's replacement factory without the Settings: a test would need no variables, but the replacement has the type of the real factory, which promises them.

## Consequences

- `defineCli` refuses, in the types and at runtime, the keys `token`, `profile`, `workspace`, `configDir` and `cacheDir`, whose variables the framework owns, every key whose flag is a Reserved name ([ADR 0007](0007-framework-flags-share-the-namespace-through-a-closed-reserved-list.md)), a key that ADR 0006 refuses as input, and a schema that takes no single text, number or boolean.
- The factory's parameter is `HostView<typeof settings>` ([ADR 0019](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md)). `Cli` has the shape as a type parameter, so `testCli` accepts the real factory in place of itself.
- Without any Project Profile a Run does not look for its project, so a file system that cannot resolve a path stops nobody who does not use them.
- A new Profile with the name of a deleted one gets the projects of that one. The files of projects that are gone stay, and stop nobody.
- The Profile is chosen after Binding and before the Confirmation, by the names alone. So `AMBIGUOUS` comes before `CONFIRMATION_REQUIRED`, and an `INVALID_INPUT` has `meta.profile: null`.
- The Settings are checked after the Confirmation, with `--dry-run` too, and also when the CLI has no factory or a test replaces it. A Discovery flag never reads them. A command under `self` does not fail for a Setting, and those under `self auth` fail for the choice of the Profile as the app's do. The others, `self profile show` aside, use no Profile: they choose none, report `null`, and fail only when `--profile` gives a name that does not exist, since a caller who names a Profile expects it to count.
- `--schema` lists `USER_ACTION_REQUIRED`, `AMBIGUOUS` and `NOT_FOUND` for every command of an app with Settings, and the first and the last for each command under `self` that takes `--profile`, and `--context` lists the variables, `<BIN>_PROFILE` among them, under `environment` ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)).
- `profile` is a Reserved name on every CLI ([ADR 0007](0007-framework-flags-share-the-namespace-through-a-closed-reserved-list.md)). Without Settings a CLI has no `self profile` and no `meta.profile`, and `--profile` does not apply.
- A suggested command carries the Profile of the Run ([ADR 0013](0013-next-names-its-target-by-command-path-and-types-it-through-the-input-export.md)).
- A Profile holds the value as the person gave it, before a `.transform()`. It is checked again on each Run, so a schema that got stricter is reported with the Profile's name.
- A schema that throws ends the Run in `INTERNAL`, as one of an input field does.
