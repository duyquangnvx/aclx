import { randomUUIDv7 } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname } from "node:path";
import process from "node:process";
import { buffer } from "node:stream/consumers";
import { isatty } from "node:tty";

import type { Host } from "./host.ts";
import { findPackageRoot } from "./package-root.ts";

const STDIN_FD = 0;
const STDOUT_FD = 1;
const STDERR_FD = 2;

export function createRealHost(): Host {
  return {
    argv: process.argv.slice(2),
    env: process.env,
    cwd: process.cwd(),
    tmpdir: tmpdir(),
    home: homedir(),
    platform: process.platform,
    packageRoot: () => {
      const [, entry] = process.argv;
      return entry === undefined ? null : findPackageRoot(dirname(realpathSync(entry)));
    },
    stdin: {
      isTTY: isatty(STDIN_FD),
      bytes: async () => new Uint8Array(await buffer(process.stdin)),
    },
    stdout: { isTTY: isatty(STDOUT_FD), write: (chunk) => void process.stdout.write(chunk) },
    stderr: { isTTY: isatty(STDERR_FD), write: (chunk) => void process.stderr.write(chunk) },
    now: () => Date.now(),
    runId: () => randomUUIDv7(),
    setExitCode: (code) => {
      process.exitCode = code;
    },
    runHandler: async (run) => run(),
  };
}
