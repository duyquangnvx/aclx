import type { HttpFailure, Refusal, RequestOutcome } from "../failure.ts";
import type { NoAnswer } from "./meaning.ts";
import type { Failed } from "./resends.ts";

const EARLIER_TRY = ", and an earlier try may have been carried out";

function triesOf({ tries }: Failed<Refusal>): string {
  return `The request was tried ${String(tries)} times`;
}

function messageOf(failed: Failed<Refusal>, last: NoAnswer, isUnknown: boolean): string {
  const isFirst = failed.tries === 1;
  const lastTry = isFirst
    ? ", so the request may or may not have been carried out"
    : ", and may or may not have been carried out";
  const doubt = last.mayHaveChanged ? lastTry : EARLIER_TRY;
  const said = isFirst ? last.what : `${last.what}. ${triesOf(failed)}`;
  return [
    isUnknown ? `${said}${doubt}` : said,
    failed.isStopped ? "The Run was stopped before the request was sent again" : undefined,
    last.advice,
  ]
    .filter((sentence) => sentence !== undefined)
    .join(". ");
}

/** Says what a request without a result means to its caller, or throws the refusal that nobody expected. `ifCarriedOut` is the outcome when the service can have carried it out, which changes nothing for a `read`. */
export function failureOf<R extends Refusal, O extends RequestOutcome>(
  failed: Failed<R>,
  ifCarriedOut: O,
): HttpFailure<R, O> {
  const { doubtful, last } = failed;
  const changes = ifCarriedOut === "unknown";
  if (last.refusal === undefined) {
    const mayHaveChanged = last.mayHaveChanged || doubtful !== undefined;
    const outcome = mayHaveChanged ? ifCarriedOut : "not_applied";
    const message = messageOf(failed, last, changes && mayHaveChanged);
    return { ...last.reason, ok: false, outcome, message };
  }
  const { refusal, reason, what } = last;
  if (changes && doubtful !== undefined) {
    const message = `${doubtful.what}. ${triesOf(failed)}${EARLIER_TRY}, which can be why the last one was refused: ${what}`;
    return { ...doubtful.reason, refusal, ok: false, outcome: ifCarriedOut, message };
  }
  if (reason.reason === "unexpected") throw reason.error;
  return { ...reason, ok: false, message: what };
}
