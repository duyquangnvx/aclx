# A Run is stopped through one signal, and the framework names the cause

The caller limits any Run with `--timeout`, and whoever runs the CLI can stop it with an Interrupt, SIGINT or SIGTERM. When the Deadline passes or an Interrupt arrives, the framework aborts the one `signal` it gave to the Dependencies factory, `plan` and `run`, and starts no further stage. App code passes `signal` to whatever it waits for and reports what it knows as after any other failure. It has a Grace period of 500 ms to do so, after which the framework answers without it. The framework replaces the Error code, the exit code and the `details` with those of the cause, and keeps what only the app knows: the `outcome`, the suggested command and the message. We chose this because the two halves of the answer live in different places. A handler sees a request that was cut off and cannot tell why, while the framework knows the cause and not what the request changed.

## Considered Options

- The handler reports the cause itself, by reading `signal.reason` or returning a timeout code: every app would write the same translation, and one that forgets it blames the service for a limit the caller set.
- Failing a Run that succeeds after its Deadline: simpler to state, but the caller loses the ID of what was created and creates it again.
- Waiting for app code for as long as it takes: nothing is left running, but one handler that ignores `signal` costs the agent its answer, because what runs the CLI kills the process first.
- A longer Grace period, such as 2 s: in one measurement a command that Claude Code stopped was gone between 0.6 and 1.6 s after SIGTERM, so the Envelope would come too late.
- A Timeout the command declares, as a default or a ceiling: no command needs one yet, and one default would have to suit both a lookup and a large upload.
- Durations without a unit: [POSIX `timeout`](https://pubs.opengroup.org/onlinepubs/9799919799/utilities/timeout.html) reads a bare number as seconds and zero as no limit, while Node's timers count milliseconds, so either reading would surprise someone.

- Ending the process by the signal itself, once the Envelope is out: a shell then sees that the signal ended the program, and Bash also stops the script around it. A caller that starts the CLI from Node or Python would get a signal in place of the exit code, though, and the exit codes are part of the contract.
- A second Interrupt that ends the process at once, as many programs do: with a Grace period of 500 ms nobody waits long enough to need it, and it would cost the Envelope.

## Consequences

### The Timeout

- `--timeout` takes a positive whole number and a unit: `500ms`, `30s`, `2m`, `1h`. Anything else, a repeated flag included, is `INVALID_INPUT` before the Dependencies are built. [`kubectl wait`](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_wait/) takes the same form. Refusing a fraction and a compound duration is an aclx choice: one duration then has one plain form.
- The largest value is 2,147,483,647 ms, about 24 days, the [longest delay of a Node timer](https://nodejs.org/download/release/v24.16.0/docs/api/timers.html#settimeoutcallback-delay-args). Node turns a longer one into 1 ms.
- Without the flag a Run has no limit. This is a common pattern: [gRPC](https://grpc.io/docs/guides/deadlines/) sets no deadline by default either and leaves it to the client. The limit of a single request stays with the app's client.
- The Timeout starts when the Run starts, before the command is loaded, and ends when the Run has its result. Discovery flags are answered before a Run exists, so they ignore it ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)).
- The Deadline is measured on the monotonic clock, so a change of the system time does not move it. It is read again whenever a stage ends, because code that blocks the event loop also holds back the timer. Both Hosts use the real clock for it: a Timeout means the same in `testCli`, whose `now` stands still.

### The signal

- Each Run has one [`AbortSignal`](https://nodejs.org/download/release/v24.16.0/docs/api/globals.html#class-abortsignal), present without a Timeout too, so app code never checks for it. `fetch` and most Node APIs take one as it is. This is guidance: the [DOM standard](https://dom.spec.whatwg.org/#abortcontroller-api-integration) asks the same of web platform APIs whose operations can be aborted.
- Its `reason` is the standard `AbortError` and does not name the cause, so no app comes to depend on it. This is an aclx choice.
- Following `signal` is up to the app. Code that ignores it is left behind when the Grace period is over. This is an aclx choice, since nothing in the process can end a function from outside.
- From the Cancellation until the process ends, an error that reaches nobody neither ends the process nor changes the Envelope or the exit code. Aborting `signal` rejects every promise that follows it, and Node ends the process with exit code 1 for one that nobody awaits at that moment: the second in `await a; await b`, for example. This is an aclx choice. Node [advises against going on after such an error](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#warning-using-uncaughtexception-correctly), because the state of the program is unknown, but a cancelled Run does not go on: it only answers. An error that has nothing to do with the Cancellation cannot be told apart, so it is treated the same. Before a Cancellation, Node's default stays.
- `--debug` prints such an error before the Envelope, like a thrown one. One that comes later is not printed, since the Envelope is the last line ([ADR 0001](0001-success-on-stdout-failure-envelope-on-stderr.md)).
- Two errors still end the process as without a Cancellation, because an exit code of 0 would hide that the answer was lost: one of stdout or stderr itself, such as a reader that is gone or a full disk, and one that keeps the framework from writing its answer.

### Interrupts

- SIGINT and SIGTERM cause the same Cancellation as the Deadline, and the failure is `CANCELLED` with exit code 130 or 143 ([ADR 0008](0008-expected-failures-are-returned-from-a-closed-catalog.md)). Everything below about the Grace period, paging, delivery and what the caller is told holds for both causes.
- The first cause decides, and whatever comes after it changes nothing: neither a second Interrupt nor a Deadline. This is an aclx choice. A Deadline that has passed on the clock when the Interrupt is heard came first, also when a blocked event loop held back its timer. When an Interrupt was sent is unknown, so only the clock gives one answer whichever callback runs first.
- The Host listens from the start of the Run. A Discovery flag never gets that far, and before it, while the CLI's own module loads, an Interrupt ends the process as it does any program.
- The Host stops listening once the output has been written out, and an Interrupt then ends a process that something the handler left behind keeps alive. While the output waits for its reader, an Interrupt has no effect, so that it cannot cut an Envelope in two. That lasts 2 s at most: a reader that never reads would otherwise make a process that ignores every Interrupt. Both are aclx choices.
- The exit code is that of a program that ended by itself. Bash therefore goes on with a script after Ctrl+C, where it would stop if the signal had ended the program.
- Every other signal keeps its default behaviour. On Windows only Ctrl+C arrives as an Interrupt. There [`kill`](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#signal-events) ends a process at once, so a harness that stops one gets no Envelope, and nothing in the process can prevent that.

### The Grace period

- A cancelled Run has 500 ms to finish, the disposal of its Dependencies included. The length is an aclx choice, from what harnesses do. Asking first and forcing later is a common pattern, as in [`timeout -k`](https://www.gnu.org/software/coreutils/manual/html_node/timeout-invocation.html).
- It starts when `signal` is aborted, not at the Deadline or when the Interrupt was sent. A handler that blocked the event loop past the Deadline then still has 500 ms from the moment it can hear the request. One that never gives the event loop back gets no Envelope, and nothing inside the process can change that.
- When it is over, the framework stops waiting, for whatever it was waiting for. It reports the failure with the `outcome` of the stage the Run was in, the same one a throw there gets, writes the Envelope and ends the process ([ADR 0014](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md)).
- The Dependencies are not disposed while a handler may still be using them. Those that a factory builds too late are not disposed either.
- A result that is decided stands. When only the disposal overruns, the Envelope carries the `DISPOSE_FAILED` warning. When the module of a suggested command does not load in time, that command is dropped with the `NEXT_FAILED` warning, and a failure returned before the Cancellation keeps its code. Saving an Envelope above the Output budget is part of writing the answer, so neither the Cancellation nor the Grace period cuts it short.
- Without a Cancellation nothing is cut short: a handler and a disposal are awaited for as long as they take.
- The Timeout has to be known before the command's module is loaded, while only the command's declaration says whether `--timeout` is the value of the flag before it. A Run must not fail on a Timeout nobody gave, so loading is limited only when `--timeout` cannot be such a value: nothing stands before it, or a word, a token with `=`, or a Framework flag that takes no value. Otherwise loading has no limit, a module that never finishes loading included. The time still counts from the start of the Run, so a Deadline that passed meanwhile stops the Run once Binding has read the Timeout. This is an aclx choice.

### Paging and delivery

We know of no standard for what a stopped program does with a result it is delivering, so these are aclx choices, except where a point names a source.

- Between two pages of `--all` the framework looks at the clock and asks for no further page after the Cancellation. The items it has are dropped, as after any page that fails.
- A file becomes visible in one step, the rename at the end ([ADR 0015](0015-core-takes-one-runtime-dependency-and-writes-the-rest.md)). So its delivery may finish within the Grace period and is then a success, also when it starts after the Cancellation: a handler that succeeds late would lose its result otherwise. Several Artifacts are one delivery.
- With `--output -` it depends on who holds the result. What the framework holds in full is work that was done: bytes, a file that a File reference names, and the items of a Collection once their last page is there. It may be sent within the Grace period and is then a success. When stdout is read too slowly for that, the Run fails.
- Of a stream the app returned, no chunk follows the Cancellation. The framework cannot tell how much is left, so a chunk that would come after it ends the Run in the failure. A stream that ends without one is a success.
- What was sent before a failure stays on stdout. The framework sends in pieces of 64 KiB and waits for the reader before each, so that it notices a slow one, little goes out after the failure, and a stream without an end does not fill the memory. Waiting for the reader is guidance: Node [warns against writing to a stream that is not draining](https://nodejs.org/download/release/v24.16.0/docs/api/stream.html#writablewritechunk-encoding-callback).
- When the Grace period is over, a delivery that is still under way renames nothing any more, and a stream that still yields is cut off. One gap stays: a rename that was already handed to the system can still take effect after the failure was reported. The file is whole then. Waiting for the rename would trade the answer for a file system that may never reply.
- Removing temporary files, the spool of `--all --output -` included, never decides the result. When it fails or outlasts the Grace period, the Envelope carries the `CLEANUP_FAILED` warning ([ADR 0003](0003-one-project-workspace-owned-by-core.md)).

### What the caller is told

These are aclx choices. They apply the outcomes, strategies and exit codes of [ADR 0008](0008-expected-failures-are-returned-from-a-closed-catalog.md), which names the sources of those.

- After the Cancellation, a failure that app code returns or throws within the Grace period becomes `DEADLINE_EXCEEDED` or `CANCELLED`. The message is the framework's sentence naming the limit or the signal, then the handler's own message, which may name what was created. For `fail('INVALID_INPUT')` the messages of its issues take that place. The code's default message and a thrown message are left out.
- The strategy is derived from the new code ([ADR 0008](0008-expected-failures-are-returned-from-a-closed-catalog.md)), also when the handler chose one: that choice was made for another cause.
- A throw gets the `outcome` of its stage, as without a Cancellation: `not_started` before `plan` or `run`, `not_applied` in `plan` and on a `read`, `unknown` in `run` of another command, and `applied` once `run` has returned. The thrown error still reaches `--debug` and `testCli`'s `thrown`.
- `run` is not called when the Run was cancelled during `plan`, even if `plan` returned its result. In a dry run that plan is the result, so it stands.
- A success after the Cancellation stands with exit code 0. When it exceeds the Output budget it fails with `OUTPUT_LIMIT_EXCEEDED` as always, since the Run itself succeeded.
- Failures the framework finds by itself keep their code after the Cancellation: `INVALID_INPUT` from Binding and `ARTIFACT_WRITE_FAILED`. The Cancellation did not cause them, and a call without one would fail in the same way.
