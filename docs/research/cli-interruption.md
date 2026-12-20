# What can a Node.js CLI interrupt?

A CLI can request cancellation while JavaScript can still run. It cannot guarantee a deadline, cleanup or a final message from inside a blocked or dying process.

## What reaches JavaScript

The [core runtime range](../../packages/core/package.json) is `^24.16.0 || >=26.1.0`. These signal rules come from Node [24.16.0](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#signal-events) and [26.1.0](https://nodejs.org/download/release/v26.1.0/docs/api/process.html#signal-events). The [24.x](https://nodejs.org/docs/latest-v24.x/api/process.html#signal-events) and [current](https://nodejs.org/api/process.html#signal-events) docs clarify that delivery is asynchronous. An empty event loop can exit before the listener runs.

- **All three platforms.** Ctrl+C usually generates `SIGINT`, subject to terminal settings. Raw mode disables that route. A [readline interface](https://nodejs.org/download/release/v24.16.0/docs/api/readline.html#event-sigint) can emit its own `SIGINT` on input.
- **Linux and macOS.** By default, `SIGINT` and `SIGTERM` reset the terminal and terminate the process with conventional status `128 + signal number`. A listener replaces that signal's default behavior. A `SIGHUP` listener likewise suppresses default termination.
- **Windows.** Ctrl+Break generates `SIGBREAK`. Closing the console can generate `SIGHUP` before forced termination. [Windows limits the close handler's time](https://learn.microsoft.com/en-us/windows/console/handlerroutine), so there is no guaranteed cleanup window. Node accepts a `SIGTERM` listener even though Windows lacks native `SIGTERM`. Node's `process.kill()` and `subprocess.kill()` with `SIGINT`, `SIGTERM` or `SIGKILL` terminate the target unconditionally, even when the parent reports a signal.

## Deadline and cancellation limits

An [AbortSignal](https://nodejs.org/download/release/v24.16.0/docs/api/globals.html#class-abortsignal) emits `abort` at most once. A handler can check `throwIfAborted()`, observe the event or pass the signal to an API that supports it. `AbortSignal.any()` can combine an explicit abort with `AbortSignal.timeout(ms)` and preserves the triggering reason. A handler that ignores cancellation can keep working after [Promise.race()](https://tc39.es/ecma262/multipage/control-abstraction-objects.html#sec-performpromiserace) lets the caller stop waiting.

[Timers](https://nodejs.org/download/release/v24.16.0/docs/api/timers.html#settimeoutcallback-delay-args) promise no exact firing time. A [blocked event loop](https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop) delays both timer callbacks and JavaScript signal listeners, potentially forever. Polling a timer-backed signal inside that loop cannot make the timer fire. In [24.16.0](https://github.com/nodejs/node/blob/v24.16.0/lib/internal/abort_controller.js#L202-L216) and [26.1.0](https://github.com/nodejs/node/blob/v26.1.0/lib/internal/abort_controller.js#L202-L216), `AbortSignal.timeout()` uses an unreferenced timer, so the timer alone cannot keep the process alive. This is an implementation detail.

## Cleanup and exit reporting

[Event emitters](https://nodejs.org/download/release/v24.16.0/docs/api/events.html#events) ignore listener return values. Graceful shutdown depends on keeping the loop alive through asynchronous cleanup. [beforeExit](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#event-beforeexit) can schedule work on natural drain but skips explicit termination. [exit](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#event-exit) permits synchronous work only. [process.exitCode](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#processexitcode_1) sets the status for a natural exit. Calling [process.exit()](https://nodejs.org/download/release/v24.16.0/docs/api/process.html#processexitcode) can truncate stdout or stderr.

Uncatchable [SIGKILL](https://nodejs.org/api/process.html#signal-events) or Windows [TerminateProcess](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-terminateprocess) can bypass `finally`, cleanup and output. A [Node parent](https://nodejs.org/download/release/v24.16.0/docs/api/child_process.html#event-exit) receives either an exit code or a terminating signal, with the other field null. Stdio may stay open until [close](https://nodejs.org/download/release/v24.16.0/docs/api/child_process.html#event-close).

**Local interruption leaves the remote outcome unknown.** For example, [HTTP allows a request to take effect even if its response never arrives](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2).
