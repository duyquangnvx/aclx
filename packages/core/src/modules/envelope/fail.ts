import {
  type DeclarableCode,
  type Details,
  isDeclarableCode,
  type Outcome,
  type RecoveryStrategy,
  takesDetails,
} from "./catalog.ts";
import type { Suggestion } from "./suggestion.ts";

export type HandlerOutcome = Exclude<Outcome, "not_started">;

const FAILED: unique symbol = Symbol("aclx.failed");

type FailOptions<
  O extends HandlerOutcome,
  S extends RecoveryStrategy | undefined,
  G extends Suggestion | undefined,
> = {
  readonly message?: string;
  readonly outcome?: O;
  readonly strategy?: S;
  readonly command?: G;
};

/** An Expected failure a handler returns; build it with `fail`. */
export interface Failed<
  C extends DeclarableCode = DeclarableCode,
  O extends HandlerOutcome = HandlerOutcome,
  S extends RecoveryStrategy | undefined = RecoveryStrategy | undefined,
  G extends Suggestion | undefined = Suggestion | undefined,
> {
  readonly [FAILED]: true;
  readonly code: C;
  readonly details: Details<C>;
  readonly message: string | undefined;
  readonly outcome: O;
  readonly strategy: S;
  readonly command: G;
}

type FailArgs<
  C extends DeclarableCode,
  O extends HandlerOutcome,
  S extends RecoveryStrategy | undefined,
  G extends Suggestion | undefined,
> =
  Details<C> extends null
    ? [options?: FailOptions<O, S, G>]
    : [detailsAndOptions: Details<C> & FailOptions<O, S, G>];

type FailInput = FailOptions<
  HandlerOutcome,
  RecoveryStrategy | undefined,
  Suggestion | undefined
> & {
  readonly [detail: string]: unknown;
};

/**
 * Reports an Expected failure: a handler or a plan returns it for one of the command's declared Error codes, with
 * the code's details beside the optional `message`, `outcome` (default `not_applied`, a plan's only one), `strategy`,
 * which replaces the derived recovery strategy, and `command`, the `next(path, input)` to suggest.
 */
export function fail<
  const C extends DeclarableCode,
  const O extends HandlerOutcome = "not_applied",
  const S extends RecoveryStrategy | undefined = undefined,
  const G extends Suggestion | undefined = undefined,
>(code: C, ...args: FailArgs<C, O, S, G>): Failed<C, NoInfer<O>, NoInfer<S>, NoInfer<G>>;
export function fail(code: DeclarableCode, input: FailInput = {}): Failed {
  if (!isDeclarableCode(code)) {
    throw new TypeError(
      `fail() expected an Error code a handler may return, got '${String(code)}'`,
    );
  }
  const { message, outcome = "not_applied", strategy, command, ...details } = input;
  return {
    [FAILED]: true,
    code,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the overload ties the rest of the argument to the code's details.
    details: (takesDetails(code) ? details : null) as Details<DeclarableCode>,
    message,
    outcome,
    strategy,
    command,
  };
}

export function isFailed(value: unknown): value is Failed {
  return typeof value === "object" && value !== null && FAILED in value;
}
