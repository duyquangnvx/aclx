import type { GiveToken } from "../../definition/auth.ts";
import { obstacleIn, type SignInObstacle } from "../../envelope/obstacle.ts";
import type { NoAnswer } from "./meaning.ts";

type Given = { readonly ok: true; readonly token: string | undefined } | NoAnswer;

function withoutToken(obstacle: SignInObstacle): NoAnswer {
  const nothingSent = { ok: false, mayHaveChanged: false } as const;
  const { message } = obstacle;
  switch (obstacle.code) {
    case "AUTH_REQUIRED":
      return { ...nothingSent, reason: { reason: "unauthorized" }, what: obstacle.problem };
    case "UNAVAILABLE": {
      const reason =
        obstacle.strategy === "manual"
          ? ({ reason: "misconfigured", cause: obstacle.details.cause } as const)
          : ({ reason: "unavailable", cause: obstacle.details.cause } as const);
      return { ...nothingSent, reason, what: message };
    }
    case "USER_ACTION_REQUIRED":
      return { ...nothingSent, reason: { reason: "needs-person" }, what: message };
  }
}

/** Gets the token for a request, or another one than `refused`, and says why the framework has none as the failure of the request. An error of the app's own `giveToken` is thrown, except in a stopped Run, which then has no token. */
export async function tokenFrom(
  giveToken: GiveToken,
  signal: AbortSignal,
  refused?: string,
): Promise<Given> {
  try {
    const token = await (refused === undefined ? giveToken() : giveToken({ refused }));
    return { ok: true, token };
  } catch (thrown) {
    if (signal.aborted) return { ok: true, token: undefined };
    const obstacle = obstacleIn(thrown);
    if (obstacle === null) throw thrown;
    return withoutToken(obstacle);
  }
}
