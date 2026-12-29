import { execFile } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";

import type { NpmEnd } from "./host.ts";

function npmBeside(node: string): string | null {
  const folder = dirname(node);
  const shipped =
    process.platform === "win32"
      ? join(folder, "node_modules", "npm", "bin", "npm-cli.js")
      : join(folder, "npm");
  const isThere = statSync(shipped, { throwIfNoEntry: false }) !== undefined;
  return isThere ? realpathSync(shipped) : null;
}

/** Runs the npm that ships with the Node at the path `node`, which may be another one than the first on the PATH, and collects what it writes. */
export async function runNpm(
  node: string,
  args: readonly string[],
  signal: AbortSignal,
): Promise<NpmEnd> {
  const npm = npmBeside(node);
  if (npm === null) return { kind: "absent", node };
  return new Promise((resolve, reject) => {
    const child = execFile(
      node,
      [npm, ...args],
      { signal, killSignal: "SIGKILL", windowsHide: true },
      (error, stdout, stderr) => {
        if (error === null) resolve({ kind: "ended", exitCode: 0, stdout, stderr });
        else if (signal.aborted || typeof error.code === "string") reject(error);
        else resolve({ kind: "ended", exitCode: error.code ?? null, stdout, stderr });
      },
    );
    child.stdin?.end();
  });
}
