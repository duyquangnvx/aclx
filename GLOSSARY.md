# aclx

A TypeScript framework for CLIs that agents call through a shell. This glossary holds the language shared by the framework, the CLIs built on it, and the agents that call them.

## Language

### Output

**Envelope**:
The JSON document a command writes for one invocation, discriminated by `ok`: the declared result under `data` (or the dry-run `plan`), the command that asks about unfinished work under `next`, framework metadata under `meta`, or the failure under `error`.
_Avoid_: response, wrapper, payload

**Payload**:
The command's result itself without an Envelope, as written by `--value` (a scalar) or `--output` (file content or a collection).
_Avoid_: raw output, body

**Collection**:
A command result that is a list of items of one declared shape, which the caller can narrow to some fields and read page by page; the list is `data`, and what the caller needs to know about the rest of the list travels in `meta`.
_Avoid_: list output, result set, table

**Output budget**:
The largest Envelope a command may write to stdout; a larger result is a failure that keeps the full result in an Artifact, never a truncated or reshaped success.
_Avoid_: output limit, max size, quota

**Delivery mode**:
How a command's declared result reaches the caller (inline, file, stream), chosen by the declaration and the caller's flags, never by the size of the data.
_Avoid_: output mode, format (format is the encoding, such as JSON)

### Schema

**Resource type**:
A schema for a value the framework must resolve before the handler sees it (reading a file the caller names) or deliver after the handler returns it (writing bytes as an Artifact), such as an image or a file. Every other field is plain data the developer describes with the schema library alone.
_Avoid_: custom type, rich type, data type

**Source**:
What a handler receives for a Resource type field of its input: content the caller named, already checked to exist and to be of the declared kind, and read only when the handler asks for it.
_Avoid_: input file, handle, resource

**Content**:
What a handler returns for a Resource type field of its output, such as bytes, a stream or a path, for the framework to deliver; the caller never sees it, only the File reference it becomes.
_Avoid_: binary source, blob, output data

**Binding**:
How a caller passes a command's input through the shell (positionals, flags, file flags, an Input document), as opposed to the input schema, which says what the handler receives.
_Avoid_: argument mapping, CLI options

**Secret field**:
An input field whose value never stands on the command line, only in a file, on stdin or in the Input document, and which the framework repeats in nothing it writes.
_Avoid_: password field, sensitive input, masked field

**Input document**:
A JSON document holding a command's input under the same keys as its input schema, passed through `--input` from a file or stdin.
_Avoid_: input file, JSON input, payload

### Execution

**Effect**:
What a command does to the state the caller's domain can observe: `read` changes nothing, `write` creates or changes something, `destructive` removes something that cannot be restored, or replaces a value that the caller could not have read before and put back. Files, caches and credentials the framework manages on the command's behalf are not part of the effect.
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

### Failure

**Error code**:
The name of one kind of failure from the framework's closed catalog, which fixes the shape of the details that come with it; an agent branches on it, and every CLI built on the framework shares the same list.
_Avoid_: error type, status, reason

**Expected failure**:
A failure a command's handler or its plan returns as a value, with an Error code the command declares, or with the one for invalid input, which every command may report; anything either throws instead is unexpected.
_Avoid_: business error, handled error, exception

**Refusal**:
An answer by which a service declines a request, and which the command that sent it expects.
_Avoid_: rejection, error response

**Obstacle**:
What keeps the framework from giving a Run something that it needs, such as a Setting without a value, a missing Sign-in, or a proxy address that cannot be used. The framework finds it and says in the failure what to do about it.
_Avoid_: blocker, precondition, refusal (an answer of a service)

**Resend**:
A request that the framework's HTTP client sends again within one Run.
_Avoid_: retry, which is the caller's repeat of a command, as in the recovery strategy

**Outcome**:
What a failure says about the change its Run was asked to make: not started, not applied, applied, partly applied, or unknown.
_Avoid_: status, result

**Recovery**:
The advice in a failure on what the caller should do next: a strategy, which the framework derives and the app may replace, and for some strategies the exact command to run.
_Avoid_: hint, action, fix

**Run**:
One invocation of a command, identified by a time-sortable id that names its Artifact directory and appears in every Envelope it produces.
_Avoid_: request, operation (reserved for a Run the framework can later look up and recover)

**Timeout**:
How long the caller allows one Run to take, given with `--timeout`.
_Avoid_: time limit, request timeout (a client's own)

**Deadline**:
The moment a Run's Timeout ends.
_Avoid_: expiry

**Interrupt**:
A SIGINT or SIGTERM that whoever runs the CLI sends to its process.
_Avoid_: kill, signal (the `AbortSignal` a handler gets)

**Uncaught error**:
An error in the app's code that reaches nobody, such as a promise that rejects while nothing awaits it, an `error` event without a listener, or a throw in a timer callback.
_Avoid_: unhandled rejection (only one kind), crash

**Cancellation**:
The request that a Run stop, made by its Deadline, by an Interrupt, by an Uncaught error, or because its output can no longer be written; work may go on after it.
_Avoid_: abort, termination

**Grace period**:
The short time a cancelled Run has to finish before the framework reports it without waiting any longer.
_Avoid_: shutdown timeout

**Host**:
Everything a Run reads from or writes to outside the CLI's own code: its arguments, standard streams, environment, working directory, clock, exit code, the Interrupts sent to it and the npm of its Node. A real process is one Host; a test supplies another.
_Avoid_: harness (reserved for the agent harness that runs the CLI), environment, runtime

**Dependencies**:
The app's own objects a handler works through, such as an API client or a database, built from its Settings and Sign-in for each Run that reaches its handler and replaced by a test with its own.
_Avoid_: context (reserved for the CLI context), ctx, services, container

**Setting**:
A value an app declares that says where and how its CLI works, such as a service's URL; it comes from an environment variable, a Profile or its default, and never fills an input field.
_Avoid_: option, preference, config value

**Profile**:
One name on a person's machine for a set of Setting values and at most one Sign-in. A Run uses at most one Profile, which its caller can name.
_Avoid_: account, context, environment

**Project Profile**:
The Profile a person chose for one project, kept in their own configuration and never in the project. It is a name, which stays when the Profile is deleted.
_Avoid_: binding (reserved for how input passes the shell), project config

**Sign-in**:
What a Profile holds after a person approved the CLI at a server or gave it an access token: the token, what the server gave to renew and end it, the server it is for and the account. It outlives its access token, which the framework renews. A token in the environment takes its place for one Run.
_Avoid_: session, login (the command)

**Waiting sign-in**:
What a Profile holds from the moment the CLI asks a person to approve it until that leads to a Sign-in or ends: the link, and what the CLI needs to get the tokens. A Profile has at most one, beside the Sign-in it may already have.
_Avoid_: pending sign-in, sign-in attempt, session

**Stray output**:
Anything code of the CLI writes to the process's standard output other than through the framework, such as a `console.log` in a handler, in a schema or in a library they call; it breaks the promise that standard output carries only the Envelope.
_Avoid_: leaked output, console noise

### Storage

**Workspace**:
The `.<bin>/` directory a CLI keeps for one project, holding the Artifacts its commands write; it sits at the git root (or the working directory outside a repository) and exists only after the first write.
_Avoid_: project directory, state directory, output folder

**Artifact**:
A file a command writes into the Workspace as part of its result, kept after the run so the caller can read it with its own tools.
_Avoid_: attachment, output file, temp file

**File reference**:
The value in `data` that points the caller at a file: its absolute path, media type and size, issued only by the framework for a file that exists.
_Avoid_: file path, link, handle

### Discovery

**Discovery flag**:
A Framework flag that describes the CLI instead of running a command: `--help`, `--schema`, `--context` and `--version`. It never runs a handler, never validates the rest of the arguments, and never touches the Workspace.
_Avoid_: meta command, introspection command

**CLI context**:
What `--context` reports about the installed CLI: its name and version, the absolute paths of the documentation and changelog it ships, the environment variables it reads, and the fields its developer adds. It describes the executable, never the project the caller is working in.
_Avoid_: environment, status, manifest

**Shipped resource**:
A file or directory the CLI's package carries for agents to read, such as its documentation, changelog or skills, declared on the CLI definition and reported by absolute path, never printed.
_Avoid_: asset, bundled file, static resource

**Example**:
A sample call of one command that its developer declares: what the call is for and the input it passes. The framework shows it as a runnable command line and checks it before release.
_Avoid_: sample, usage (the synopsis generated from the schema), demo

### Names

**Command path**:
The words a caller types after the binary to reach a command, such as `issue close`; it names the command within its CLI.
_Avoid_: command name (only the last word), route

**Group**:
A named set of commands under one word of the Command path, declared with `defineGroup` and its own description, so `--help` can list it without loading its commands.
_Avoid_: namespace, subcommand set

**Framework flag**:
A flag the framework provides on a CLI rather than one bound to a command's input field, such as `--output`, `--yes` or a Discovery flag.
_Avoid_: global option, system flag, built-in flag

**Reserved name**:
A flag name, flag prefix, alias or root command name the framework keeps for itself on every command of every CLI, whether or not that command uses it, so an app cannot bind an input field or command to it.
_Avoid_: keyword, protected name, blocked name

### Packages

**Showcase**:
The CLI in this repo, with a server of its own, that uses aclx the way an outside app does. Each direction is proved on it, and Evaluation measures agents calling it.
_Avoid_: example app (an Example is a sample call), sample, demo, reference CLI

**Plugin contract**:
The interface through which code from outside an app contributes commands, flags or behaviour around a Run to a CLI.
_Avoid_: extensibility, middleware API

**Extension package**:
A package beside `@aclx/core` that offers capabilities for a domain, such as media, which an app uses through its Dependencies; it needs no Plugin contract.
_Avoid_: extension (alone), plugin, add-on

### Distribution

**Install registry**:
The registry that users install a CLI from, which the CLI declares when it is not the one the package is published to.
_Avoid_: registry (alone, where the two differ), mirror, proxy

### Skills

**Skill source**:
A skill as the CLI's package ships it: a directory holding a `SKILL.md` that may mark where the CLI context goes, plus any files beside it. It is the Shipped resource an Installed skill is made from.
_Avoid_: skill template, bundled skill

**Installed skill**:
A copy of a Skill source, made by the CLI itself, in a directory where agent harnesses look for skills, with the context mark replaced; the CLI recognises the copies it made and reports whether each one is current, outdated or changed by someone else.
_Avoid_: registered skill, skill link, deployed skill
