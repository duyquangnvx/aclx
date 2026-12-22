# aclx

A TypeScript framework for CLIs that agents call through a shell. This glossary holds the language shared by the framework, the CLIs built on it, and the agents that call them.

## Language

### Output

**Envelope**:
The JSON document for one invocation. It carries framework metadata under `meta` and uses `ok` to distinguish success (a declared result under `data`, a dry-run `plan` or a Completion report under `completion`) from failure under `error`.
_Avoid_: response, wrapper, payload

**Completion report**:
A record of how an Operation reached its goal, distinguishing work completed in earlier Runs from work done in this Run. It can establish completion even when the original result is unavailable.
_Avoid_: cached result, replayed output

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
The validated content a handler receives for a Resource type input. A Source reads lazily in ordinary Runs and provides the exact content used for comparison when a Run requires an Input fingerprint.
_Avoid_: input file, handle, resource

**Content**:
What a handler returns for a Resource type field of its output, such as bytes, a stream or a path, for the framework to deliver; the caller never sees it, only the File reference it becomes.
_Avoid_: binary source, blob, output data

**Binding**:
How a caller passes a command's input through the shell (positionals, flags, file flags, an Input document), as opposed to the input schema, which says what the handler receives.
_Avoid_: argument mapping, CLI options

**Input document**:
A JSON document passed through `--input` from a file or stdin using the command's input field names. On Resume it supplies original command fields separately from the Operation ID that selects the work. On Reconciliation it groups Original input and Check input separately.
_Avoid_: input file, JSON input, payload

### Execution

**Operation**:
One specific intent of a caller to execute a command, with a stable identity across the initial Run and any Runs that explicitly continue it. Two independent intents are separate Operations even when their inputs are identical.
_Avoid_: logical execution

**Operation semantics version**:
The app's version of the business goal a command undertakes to achieve. The goal can change even when the command accepts the same input and retains the same recovery data.
_Avoid_: CLI version, Input semantics version, Recovery data version

**Operation scope**:
The stable identities that determine on whose behalf and against which target an Operation takes effect. An Operation may have no scope by design.
_Avoid_: recovery context

**Original input**:
The business input that defined an Operation when it began, including choices made by defaults. A later Run may need only some of these fields to verify the original intent or scope.
_Avoid_: saved input, original argv

**Operation step**:
A part of an Operation's goal whose completion can be established separately for recovery. Each Step keeps its identity across Runs of the Operation.
_Avoid_: workflow stage

**Step recovery data**:
The part of a Step's result needed to continue the Operation, such as the identifier of a newly created video. A Step can be known to have completed even when this data is unavailable.
_Avoid_: step payload

**Recovery data version**:
The app's version of the structure and meaning of the data it keeps to continue an Operation. A CLI release can change this data without changing the meaning of the original command input.
_Avoid_: CLI version, Input semantics version

**Resume**:
An explicit request to continue an Operation in a new Run, preserving completed Steps and attempting only unfinished work that is safe to perform.
_Avoid_: restart, replay

**Run**:
One invocation of a command, identified by a time-sortable id that names its Artifact directory and appears in every Envelope it produces. Each invocation that continues an Operation has its own Run id.
_Avoid_: request

**Run status**:
Whether a single Run is in progress (`running`), finished with a recorded result (`succeeded` or `failed`), or ended without recording a final result (`interrupted`).
_Avoid_: execution status

**Operation ownership**:
The exclusive right of one Run to execute, retry, resume or reconcile an Operation in its local history. Other Runs can still inspect that Operation.
_Avoid_: agent ownership

**Timeout**:
The duration allowed for the work of one Run, shared across its stages, pages and retries.
_Avoid_: operation timeout

**Deadline**:
The point in time when a Run's Timeout expires and the framework requests Cancellation.
_Avoid_: kill time

**Cancellation**:
A request for ongoing work to stop. Work may still be in progress after the request.
_Avoid_: forced termination

**Liveness**:
What an observer can establish at inspection time about the process responsible for an unfinished Run. The process is still alive (`alive`), has ended (`dead`), or its presence cannot be determined (`unknown`).
_Avoid_: process health

**Operation outcome**:
What the evidence across Runs establishes about the intended business effect of one Operation (`not_started`, `not_applied`, `applied`, `partial` or `unknown`). The outcome is `applied` when the goal is met, even if the desired state already held.
_Avoid_: operation status

**Operation history**:
The persistent record of the Runs that started or continued an Operation and the evidence they gathered about its effects. Each CLI has one history per operating system user across all Workspaces on the machine.
_Avoid_: command log

**Tombstone**:
The record that identifies a deliberately deleted Operation by its ID and any scoped Idempotency key it used. It establishes that the Operation existed without saying whether its effects took place.
_Avoid_: expired Operation

**Effect**:
What a command does to the state the caller's domain can observe: `read` changes nothing, `write` creates or changes something, `destructive` removes or overwrites something that cannot be restored. Files, caches and credentials the framework manages on the command's behalf are not part of the effect.
_Avoid_: side effect (too broad), mutation

**Idempotency**:
The guarantee that repeating a command or Step with the same intent has the same intended effect. It can hold inherently (`natural`), depend on the original key's protection (`keyed`) or be absent (`none`). A `read` command is always `natural`.
_Avoid_: retryable

**Idempotency key**:
A stable value identifying attempts at the same intent. The caller supplies the key for a keyed command, its implicit Step shares that key, and the app supplies a separate key for each explicit keyed Step.
_Avoid_: request id

**Key protection**:
The guarantee from the affected system that repeating a request with its original Idempotency key cannot duplicate the intended change. Its scope and lifetime depend on that system.
_Avoid_: local key match

**Input compatibility**:
Whether a caller reusing an Idempotency key supplied the same business input as the original Operation. The available evidence can establish a match (`compatible`), a difference (`incompatible`) or neither (`indeterminate`).
_Avoid_: argv equality

**Input fingerprint**:
A versioned value derived from the complete business input of a keyed Operation. It lets a later Run check Input compatibility without retaining the original input for comparison.
_Avoid_: argv hash

**Fingerprint version**:
The framework's version of the rules for representing input and computing its Input fingerprint.
_Avoid_: hash version

**Input semantics version**:
The app's version of the meaning a command assigns to its business input. A CLI release can leave that meaning unchanged.
_Avoid_: input schema revision

**Confirmation**:
An explicit statement from the caller that it means to run a command whose declaration requires it; it records intent, not authorization.
_Avoid_: approval (reserved for an external party verifying the action), consent

### Failure

**Error code**:
The name of one kind of failure from the framework's closed catalog, which fixes the shape of the details that come with it; an agent branches on it, and every CLI built on the framework shares the same list.
_Avoid_: error type, error status, reason

**Expected failure**:
A failure a command declares it may report, by Error code, and its handler returns as a value; anything a handler throws instead is unexpected.
_Avoid_: business error, handled error, exception

**Recovery**:
The framework's guidance on the next safe action after a failed Run, a successful Reconciliation or inspection of an Operation. It identifies the strategy and its target, such as retrying a check of one Operation, and can include the exact command to run.
_Avoid_: hint, action, fix

**Reconciliation**:
An explicit, read-only check of the affected system for evidence about an Operation's intended effect. A successful check can leave the Operation outcome uncertain.
_Avoid_: status lookup

**Check input**:
Information a caller supplies for one Reconciliation, such as a candidate issue ID. It can guide the search for evidence but cannot change the original intent or establish the outcome on its own.
_Avoid_: caller proof, outcome override

**Reconciliation finding**:
What one check establishes about one Operation step (`applied`, `not_applied` or `inconclusive`). The Operation outcome accounts for all required Steps across Runs.
_Avoid_: confidence score

**Host**:
Everything a Run reads from or writes to outside the CLI's own code: its arguments, standard streams, environment, working directory, clock and exit code. A real process is one Host; a test supplies another.
_Avoid_: harness (reserved for the agent harness that runs the CLI), environment, runtime

**Dependencies**:
The app's own objects that its callbacks share within one Run, such as an API client, a database or the app's configuration. A test can supply its own.
_Avoid_: context (reserved for the CLI context), ctx, services, container

**Stray output**:
Anything a command writes to the process's standard output other than through the framework, such as a `console.log` in a handler or in a library it calls; it breaks the promise that standard output carries only the Envelope.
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
What `--context` reports about the installed CLI: its name and version, the absolute paths of the documentation and changelog it ships, and the fields its developer adds. It describes the executable, never the project the caller is working in.
_Avoid_: environment, status, manifest

**Shipped resource**:
A file or directory the CLI's package carries for agents to read, such as its documentation, changelog or skills, declared on the CLI definition and reported by absolute path, never printed.
_Avoid_: asset, bundled file, static resource

**Example**:
A sample call of one command that its developer declares: what the call is for and the input it passes. The framework shows it as a runnable command line and checks it before release.
_Avoid_: sample, usage (the synopsis generated from the schema), demo

### Names

**CLI identity**:
The stable identity of a CLI across releases and binary renames. Two CLIs can share a binary name or ship in the same package and still have distinct histories.
_Avoid_: binary identity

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

**Plugin contract**:
The interface through which code from outside an app contributes commands, flags or behaviour around a Run to a CLI.
_Avoid_: extensibility, middleware API

**Extension package**:
A package beside `@aclx/core` that offers capabilities for a domain, such as HTTP or media, which an app uses through its Dependencies; it needs no Plugin contract.
_Avoid_: extension (alone), plugin, add-on

### Skills

**Skill source**:
A skill as the CLI's package ships it: a directory holding a `SKILL.md` that may mark where the CLI context goes, plus any files beside it. It is the Shipped resource an Installed skill is made from.
_Avoid_: skill template, bundled skill

**Installed skill**:
A copy of a Skill source, made by the CLI itself, in a directory where agent harnesses look for skills, with the context mark replaced; the CLI recognises the copies it made and reports whether each one is current, outdated or changed by someone else.
_Avoid_: registered skill, skill link, deployed skill
