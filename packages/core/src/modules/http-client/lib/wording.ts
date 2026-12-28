import type { HttpFailure, Refusal, RequestOutcome } from "../failure.ts";
import type { Failed } from "./resends.ts";

const EARLIER_TRY = ", and an earlier try may have been carried out";

function triesOf({ earlier }: Failed<Refusal>): string {
  return `The request was tried ${String(earlier.length + 1)} times`;
}

function messageOf(failed: Failed<Refusal>, isUnknown: boolean): string {
  const { earlier, last, isStopped } = failed;
  const isFirst = earlier.length === 0;
  const lastTry = isFirst
    ? ", so the request may or may not have been carried out"
    : ", and may or may not have been carried out";
  const doubt = last.mayHaveChanged ? lastTry : EARLIER_TRY;
  const said = isFirst ? last.what : `${last.what}. ${triesOf(failed)}`;
  return [
    isUnknown ? `${said}${doubt}` : said,
    isStopped ? "The Run was stopped before the request was sent again" : undefined,
    last.advice,
  ]
    .filter((sentence) => sentence !== undefined)
    .join(". ");
}

/** Says what a request without a result means to its caller. `ifCarriedOut` is the outcome when the service can have carried it out, which changes nothing for a `read`. */
export function failureOf<R extends Refusal, O extends RequestOutcome>(
  failed: Failed<R>,
  ifCarriedOut: O,
): HttpFailure<R, O> {
  const { earlier, last } = failed;
  const { reason } = last;
  const doubted = earlier.findLast(({ mayHaveChanged }) => mayHaveChanged);
  const mayHaveChanged = last.mayHaveChanged || doubted !== undefined;
  const outcome = mayHaveChanged ? ifCarriedOut : "not_applied";
  const isUnknown = outcome === "unknown";
  if (reason.reason !== "refused") {
    return { ...reason, ok: false, outcome, message: messageOf(failed, isUnknown) };
  }
  if (!isUnknown || doubted?.reason.reason !== "unavailable") {
    return { ...reason, ok: false, outcome: "not_applied", message: last.what };
  }
  const message = `${doubted.what}. ${triesOf(failed)}${EARLIER_TRY}, which can be why the last one was refused: ${last.what}`;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Reason` distributes over the listed Refusals, which TypeScript cannot follow for a type parameter.
  return { ...doubted.reason, refusal: reason.refusal as R, ok: false, outcome, message };
}
