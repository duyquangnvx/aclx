import { END_OF_FLAGS } from "../reserved.ts";

/** The caller's `--timeout`: how long the Run may take, and the text that said so. */
export type Timeout = { readonly ms: number; readonly text: string };

const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;
const FORM = /^([0-9]+)(ms|s|m|h)$/u;
const LONGEST_TIMER_MS = 2_147_483_647;

export const TIMEOUT_RULE: string = `expected a positive whole number with a unit (ms, s, m or h), such as 30s, up to ${String(LONGEST_TIMER_MS)}ms`;

function isUnit(text: string): text is keyof typeof UNIT_MS {
  return Object.hasOwn(UNIT_MS, text);
}

export function parseTimeout(text: string): Timeout | null {
  const [, amount = "", unit = ""] = FORM.exec(text) ?? [];
  if (!isUnit(unit)) return null;
  const ms = Number(amount) * UNIT_MS[unit];
  return ms > 0 && ms <= LONGEST_TIMER_MS ? { ms, text } : null;
}

const FLAG = "--timeout";

/** The Timeout an argv seems to give, for the time before the command is loaded: only its declaration tells whether `--timeout` is the value of another flag. */
export function timeoutIn(argv: readonly string[]): Timeout | undefined {
  const end = argv.indexOf(END_OF_FLAGS);
  const flags = end === -1 ? argv : argv.slice(0, end);
  const index = flags.findIndex((token) => token === FLAG || token.startsWith(`${FLAG}=`));
  const given = flags[index];
  const text = given === FLAG ? flags[index + 1] : given?.slice(FLAG.length + 1);
  return text === undefined ? undefined : (parseTimeout(text) ?? undefined);
}
