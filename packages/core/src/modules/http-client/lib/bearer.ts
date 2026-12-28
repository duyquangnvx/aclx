import type { GiveToken } from "../../definition/auth.ts";
import { obstacleIn } from "../../envelope/obstacle.ts";
import { untilStopped } from "../../host/pause.ts";
import type { NoAnswer } from "./meaning.ts";

type Given = { readonly ok: true; readonly token: string | undefined } | NoAnswer;

/** Gets the token for a request, or another one than `refused`. When there is none, it says why as the failure of the request, which has changed nothing then, and it throws what `giveToken` rejects with for a reason of its own. A stopped Run ends the wait without a token. */
export async function tokenFrom(
  giveToken: GiveToken,
  signal: AbortSignal,
  refused?: string,
): Promise<Given> {
  try {
    const asked = refused === undefined ? giveToken() : giveToken({ refused });
    return { ok: true, token: await untilStopped(asked, signal) };
  } catch (thrown) {
    if (signal.aborted) return { ok: true, token: undefined };
    const obstacle = obstacleIn(thrown);
    const nothingSent = { ok: false, mayHaveChanged: false } as const;
    if (obstacle?.code === "AUTH_REQUIRED") {
      return { ...nothingSent, reason: { reason: "unauthorized" }, what: obstacle.problem };
    }
    if (obstacle?.code === "UNAVAILABLE") {
      const { message: what, details } = obstacle;
      return { ...nothingSent, reason: { reason: "unavailable", cause: details.cause }, what };
    }
    throw thrown;
  }
}
