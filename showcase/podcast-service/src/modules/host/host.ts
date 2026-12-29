import process from "node:process";

/** Writes one line to the standard output of the process that runs the service. */
export function print(line: string): void {
  process.stdout.write(`${line}\n`);
}
