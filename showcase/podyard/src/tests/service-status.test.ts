import { describe, expect, test } from "vitest";

import { everyTry } from "./faults.ts";
import { META, start } from "./start.ts";

describe("service status", () => {
  test.each([
    { signedIn: "without a token", env: {} },
    { signedIn: "with one that the service rejects", env: { PODYARD_TOKEN: "token-old" } },
  ])("says that the service answers, $signedIn", async ({ env }) => {
    const { service, podyard } = await start();

    const { envelope, exitCode } = await podyard.run(["service", "status"], {
      env: { PODYARD_URL: service.url, ...env },
    });

    expect(envelope).toEqual({ ok: true, data: { status: "ok" }, meta: META });
    expect(exitCode).toBe(0);
  });

  test("reports a service that is down or cannot be reached", async () => {
    const { podyard } = await start({
      faults: everyTry({ operation: "getStatus", call: 1, kind: "be-unavailable" }),
    });

    const down = await podyard.run(["service", "status"]);
    const unreachable = await podyard.run(["service", "status"], {
      env: { PODYARD_URL: "http://127.0.0.1:1" },
    });

    expect(down.envelope).toMatchObject({
      error: { code: "UNAVAILABLE", outcome: "not_applied", details: { cause: "upstream" } },
    });
    expect(unreachable.envelope).toMatchObject({
      error: { code: "UNAVAILABLE", outcome: "not_applied", details: { cause: "network" } },
    });
  });
});
