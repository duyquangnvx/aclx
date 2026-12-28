import { describe, expect, test } from "vitest";

import { configured, ends, onEveryCall, start, textLike } from "./podyard.ts";

const RETRY_AFTER_SECONDS = 1;

const ANNOUNCE = ["show", "announce", "show_01", "--message", "Hello", "--yes"];
const ANNOUNCEMENT = { id: textLike(/^announcement_/u), recipientCount: 10 };

const CHANGES = [
  {
    change: "episode delete",
    args: ["episode", "delete", "episode_ferry", "--yes"],
    operation: "deleteEpisode",
    data: { id: "episode_ferry", alreadyDeleted: false },
  },
  {
    change: "show announce",
    args: ANNOUNCE,
    operation: "sendAnnouncement",
    data: ANNOUNCEMENT,
  },
  {
    change: "show announce with a key",
    args: [...ANNOUNCE, "--idempotency-key", "launch-1"],
    operation: "sendAnnouncement",
    data: ANNOUNCEMENT,
  },
] as const;

describe.each(CHANGES)("$change whose reply was lost", ({ args, operation, data }) => {
  test.each([
    { service: "answers again", fault: null },
    { service: "is unavailable", fault: { kind: "be-unavailable" } },
    {
      service: "asks to wait",
      fault: { kind: "limit-rate", retryAfterSeconds: RETRY_AFTER_SECONDS },
    },
  ] as const)(
    "is made once and not reported as not made, when the service then $service",
    async ({ fault }) => {
      const service = await start([
        { operation, call: 1, kind: "drop-reply" },
        ...(fault === null ? [] : onEveryCall((call) => ({ operation, call: call + 1, ...fault }))),
      ]);

      const result = await ends(args, configured(service));

      const neverNothingChanged: unknown = expect.not.stringMatching(/^not_/u);
      expect(result).toMatchObject(
        result.ok ? { data } : { error: { outcome: neverNothingChanged } },
      );
      expect(service.writes()).toHaveLength(1);
    },
  );
});
