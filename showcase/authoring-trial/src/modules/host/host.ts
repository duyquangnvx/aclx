import { accessSync, constants } from "node:fs";
import { delimiter, dirname, extname, join } from "node:path";
import process from "node:process";

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function variable(name: string): string {
  const value = process.env[name];
  if (value === undefined) throw new Error(`Expected the environment variable ${name}`);
  return value;
}

const IS_WINDOWS = process.platform === "win32";

function program(name: string): string {
  const found = variable("PATH")
    .split(delimiter)
    .map((directory) => join(directory, IS_WINDOWS ? `${name}.exe` : name))
    .find(isExecutable);
  if (found === undefined) throw new Error(`Expected ${name} on the PATH`);
  return found;
}

/** A program with the arguments that come before those of the caller. */
export interface Tool {
  readonly command: string;
  readonly args: readonly string[];
}

function startablePackageManager(name: "npm" | "pnpm"): Tool {
  if (!IS_WINDOWS) return { command: program(name), args: [] };
  const script =
    name === "pnpm"
      ? variable("npm_execpath")
      : join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  return extname(script) === ".exe"
    ? { command: script, args: [] }
    : { command: process.execPath, args: [script] };
}

/**
 * What the kit takes from the process that runs it. `packageManager` gives the script of npm or pnpm on Windows, where
 * both are batch files, which Node.js does not start.
 */
export const host = {
  args: process.argv.slice(2),
  nodePath: process.execPath,
  variable,
  inherited: process.env,
  isWindows: IS_WINDOWS,
  program,
  packageManager: startablePackageManager,
  print: (line: string): void => {
    process.stdout.write(`${line}\n`);
  },
  printError: (line: string): void => {
    process.stderr.write(`${line}\n`);
  },
  setExitCode: (code: number): void => {
    process.exitCode = code;
  },
} as const;
