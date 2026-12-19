import { randomUUIDv7 } from "node:crypto";
import process from "node:process";
import { text } from "node:stream/consumers";
import { isatty } from "node:tty";

import type { Host } from "./host.ts";

const STDIN_FD = 0;
const STDOUT_FD = 1;
const STDERR_FD = 2;

export function createRealHost(): Host {
  return {
    argv: process.argv.slice(2),
    env: process.env,
    cwd: process.cwd(),
    stdin: { isTTY: isatty(STDIN_FD), text: async () => text(process.stdin) },
    stdout: { isTTY: isatty(STDOUT_FD), write: (chunk) => void process.stdout.write(chunk) },
    stderr: { isTTY: isatty(STDERR_FD), write: (chunk) => void process.stderr.write(chunk) },
    now: () => Date.now(),
    runId: () => randomUUIDv7(),
    setExitCode: (code) => {
      process.exitCode = code;
    },
  };
}
