import { beforeEndOfFlags, isReservedName } from "../reserved.ts";
import { takesNoValue } from "./framework.ts";
import { parseTimeout, type Timeout } from "./timeout.ts";
import { STDIN } from "./tokenize.ts";

const FLAG = "--timeout";

function mayTakeTheNextAsValue(token: string): boolean {
  if (!token.startsWith("-") || token === STDIN || token.includes("=")) return false;
  const name = token.replace(/^--/u, "");
  return !(isReservedName(name) && takesNoValue(name));
}

/** The Timeout that argv gives for certain, whatever the command declares: a `--timeout` that may be the value of the flag before it does not count. */
export function timeoutIn(argv: readonly string[]): Timeout | undefined {
  const flags = beforeEndOfFlags(argv);
  const index = flags.findIndex(
    (token, at) =>
      (token === FLAG || token.startsWith(`${FLAG}=`)) &&
      !mayTakeTheNextAsValue(flags[at - 1] ?? ""),
  );
  const given = flags[index];
  const text = given === FLAG ? flags[index + 1] : given?.slice(FLAG.length + 1);
  return text === undefined ? undefined : (parseTimeout(text) ?? undefined);
}
