import { convert } from "../../schema/wire.ts";
import { beforeEndOfFlags, flagToken, isAlias, isNegated, isReservedName } from "../reserved.ts";
import { takesNoValue } from "./framework.ts";
import { parseTimeout, type Timeout } from "./timeout.ts";

function mayTakeTheNextAsValue(token: string): boolean {
  const flag = flagToken(token);
  if (flag === null) return isAlias(token);
  if (flag.inline !== undefined || isNegated(flag.name)) return false;
  return !(isReservedName(flag.name) && takesNoValue(flag.name));
}

/** The Timeout that argv gives for certain, whatever the command declares: a `--timeout` that may be the value of the flag before it does not count. */
export function timeoutIn(argv: readonly string[]): Timeout | undefined {
  const tokens = beforeEndOfFlags(argv);
  const index = tokens.findIndex(
    (token, at) =>
      flagToken(token)?.name === "timeout" && !mayTakeTheNextAsValue(tokens[at - 1] ?? ""),
  );
  const given = tokens[index];
  if (given === undefined) return undefined;
  const text = flagToken(given)?.inline ?? tokens[index + 1];
  return text === undefined ? undefined : (parseTimeout(text) ?? undefined);
}

/** Whether argv asks for `--debug`, whatever the command declares: one that may be the value of the flag before it counts, since a stack too many costs less than one that is missing. */
export function debugIn(argv: readonly string[]): boolean {
  return beforeEndOfFlags(argv).some((token) => {
    const flag = flagToken(token);
    if (flag?.name !== "debug") return false;
    const converted = convert(flag.inline ?? "true", "boolean");
    return converted.ok && converted.value === true;
  });
}
