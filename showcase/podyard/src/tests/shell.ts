import { exec } from "node:child_process";
import { delimiter, dirname } from "node:path";
// oxlint-disable-next-line boundaries/dependencies -- A command that is pasted into a shell finds npm through the PATH of this machine.
import process from "node:process";

const NPM_CONFIGURATION = /^npm_config_/iu;

/** The environment of a person's shell without its npm configuration, with `variables` in it. Its PATH starts with `bin` and the folder of the running Node. */
export function shellEnvironment(
  bin: string,
  variables: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const { env, execPath } = process;
  const kept = Object.entries(env).flatMap(([name, value]) =>
    value === undefined || NPM_CONFIGURATION.test(name) || name.toUpperCase() === "PATH"
      ? []
      : [[name, value] as const],
  );
  const path = [bin, dirname(execPath), env["PATH"] ?? ""].join(delimiter);
  return { ...Object.fromEntries(kept), ...variables, PATH: path };
}

/** Runs a line in the default shell of the machine, `sh` or `cmd.exe`, and gives its stdout. It has the environment of this process when `env` names none. */
export async function inShell(
  line: string,
  cwd: string,
  env?: Readonly<Record<string, string>>,
): Promise<string> {
  return new Promise((resolve, reject) => {
    exec(line, { cwd, env }, (error, stdout, stderr) => {
      if (error === null) resolve(stdout);
      else reject(new Error(`${line} failed in ${cwd}\n${stdout}${stderr}`));
    });
  });
}
