import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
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

/** What the kit takes from the process that runs it. */
export const host = {
  args: process.argv.slice(2),
  nodePath: process.execPath,
  variable,
  inherited: process.env,
  program: (name: string): string => {
    const found = variable("PATH")
      .split(delimiter)
      .map((directory) => join(directory, name))
      .find(isExecutable);
    if (found === undefined) throw new Error(`Expected ${name} on the PATH`);
    return found;
  },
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
