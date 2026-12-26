import { describe, expect, test } from "vitest";

import { runBinaryUnread } from "./binary.ts";
import { WITH_FERRY } from "./ferry.ts";
import { PACKAGE_ROOT, start, TOKEN } from "./start.ts";

describe("the built binary, when nobody reads stdout", () => {
  test("says with exit code 141 alone that a download was lost", async () => {
    const { service } = await start({ accounts: WITH_FERRY });

    const { stderr, exitCode } = await runBinaryUnread(
      PACKAGE_ROOT,
      ["episode", "download", "episode_ferry", "--output", "-"],
      { PODYARD_URL: service.url, PODYARD_TOKEN: TOKEN },
    );

    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 141 });
  });

  test("tells that a Show was created, so that the caller does not create it again", async () => {
    const { service } = await start();

    const { stderr, exitCode } = await runBinaryUnread(
      PACKAGE_ROOT,
      ["show", "create", "--title", "Night Trains", "--description", "Sleeper cars"],
      { PODYARD_URL: service.url, PODYARD_TOKEN: TOKEN },
    );

    expect(JSON.parse(stderr)).toMatchObject({
      ok: false,
      error: {
        code: "STDOUT_CLOSED",
        outcome: "applied",
        recovery: { strategy: "reconcile" },
      },
    });
    expect(exitCode).toBe(141);
    expect(service.writes()).toHaveLength(1);
  });
});
