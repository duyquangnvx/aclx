import { existsSync } from "node:fs";
import process from "node:process";
import { setFlagsFromString } from "node:v8";

const LAST_NODE_MAJOR_THAT_CRASHES = 26;
const SHELL = "/bin/sh";
const DIRECTORY_THAT_IS_ALWAYS_THERE = "/";

type StandardStream = {
  readonly _handle?: { setBlocking?(isBlocking: boolean): void } | null;
};

function keepV8FromSchedulingDuringExit(): void {
  if (process.platform !== "win32") return;
  if (Number.parseInt(process.versions.node, 10) > LAST_NODE_MAJOR_THAT_CRASHES) return;
  // oxlint-disable-next-line no-comments/disallowComments -- A bug of Node in versions that aclx supports.
  // On Windows, Node before 24.20.0 and 26.7.0 crashes when V8 starts this timer during `process.exit()`, as it does soon after a few calls of `fetch`: https://github.com/nodejs/node/pull/61999. Remove this once `engines` excludes them.
  setFlagsFromString("--wasm-caching-timeout-ms=0");
}

function canBecomeAShell(): boolean {
  const mayStartAProgram = !("permission" in process) || process.permission.has("child");
  return (
    process.execve !== undefined &&
    process.platform !== "win32" &&
    mayStartAProgram &&
    existsSync(SHELL)
  );
}

function leaveBlockingForTheNextProgram(stream: object): void {
  const { _handle: handle }: StandardStream = stream;
  handle?.setBlocking?.(true);
}

function exitAsAShell(): void {
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  leaveBlockingForTheNextProgram(process.stdin);
  leaveBlockingForTheNextProgram(process.stdout);
  leaveBlockingForTheNextProgram(process.stderr);
  process.chdir(DIRECTORY_THAT_IS_ALWAYS_THERE);
  process.execve?.(SHELL, [SHELL, "-c", `exit ${String(process.exitCode ?? 0)}`], {});
}

/** Ends the process at once with the exit code that was set, after the `exit` listeners of the app, also when one of them throws. */
export function endProcess(): never {
  keepV8FromSchedulingDuringExit();
  const leave = canBecomeAShell() ? exitAsAShell : () => {};
  process.on("exit", leave);
  try {
    // oxlint-disable-next-line eslint-js/no-restricted-syntax -- Work the framework stopped waiting for keeps the process alive, and both streams have been written out.
    process.exit();
  } catch {
    leave();
    // oxlint-disable-next-line eslint-js/no-restricted-syntax -- An `exit` listener of the app threw, and Node calls none of them a second time.
    process.exit();
  }
}
