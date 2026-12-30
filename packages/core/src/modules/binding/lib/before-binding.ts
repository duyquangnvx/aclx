import { convert } from "../../schema/wire.ts";
import { beforeEndOfFlags, isReservedName } from "../reserved.ts";
import { takesNoValue } from "./framework.ts";
import { parseTimeout, type Timeout } from "./timeout.ts";
import { STDIN } from "./tokenize.ts";

const TIMEOUT = "--timeout";
const DEBUG = "--debug";

function gives(token: string, flag: string): boolean {
  return token === flag || token.startsWith(`${flag}=`);
}

function inlineValue(token: string, flag: string): string | undefined {
  return token === flag ? undefined : token.slice(flag.length + 1);
}

function mayTakeTheNextAsValue(token: string): boolean {
  if (!token.startsWith("-") || token === STDIN || token.includes("=")) return false;
  const name = token.replace(/^--/u, "");
  return !(isReservedName(name) && takesNoValue(name));
}

/** The Timeout that argv gives for certain, whatever the command declares: a `--timeout` that may be the value of the flag before it does not count. */
export function timeoutIn(argv: readonly string[]): Timeout | undefined {
  const flags = beforeEndOfFlags(argv);
  const index = flags.findIndex(
    (token, at) => gives(token, TIMEOUT) && !mayTakeTheNextAsValue(flags[at - 1] ?? ""),
  );
  const given = flags[index];
  if (given === undefined) return undefined;
  const text = inlineValue(given, TIMEOUT) ?? flags[index + 1];
  return text === undefined ? undefined : (parseTimeout(text) ?? undefined);
}

/** Whether argv asks for `--debug`, whatever the command declares: one that may be the value of the flag before it counts, since a stack too many costs less than one that is missing. */
export function debugIn(argv: readonly string[]): boolean {
  return beforeEndOfFlags(argv).some((token) => {
    if (!gives(token, DEBUG)) return false;
    const converted = convert(inlineValue(token, DEBUG) ?? "true", "boolean");
    return converted.ok && converted.value === true;
  });
}
