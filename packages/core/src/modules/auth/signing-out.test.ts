import { join } from "node:path";

import { describe, expect, onTestFinished, test } from "vitest";

import type { TestClient } from "../../testing.ts";
import type { Interrupt } from "../host/host.ts";
import { tempDir, unremovable } from "./tests/files.ts";
import {
  deviceCli,
  LOGOUT,
  type Provider,
  type Script,
  signedInClient,
  startProvider,
  until,
} from "./tests/provider.ts";

const DELETE = ["self", "profile", "delete", "live", "--yes"];
const BOTH = [{ argv: LOGOUT }, { argv: DELETE }];

type Send = (signal: Interrupt) => void;

type SignedIn = {
  readonly provider: Provider;
  readonly client: TestClient;
  readonly config: string;
};

async function signedIn(script: Script = {}): Promise<SignedIn> {
  const config = await tempDir();
  const provider = await startProvider(script);
  const options = { env: { POD_YARD_CONFIG_DIR: config } };
  const client = await signedInClient(provider, deviceCli(), options);
  return { provider, client, config };
}

function revocations({ received }: Provider): number {
  return received.filter(({ path }) => path === "/revoke").length;
}

async function unremovableInTest(file: string): Promise<() => Promise<void>> {
  const allow = await unremovable(file);
  onTestFinished(allow);
  return allow;
}

describe.each(BOTH)("$argv", ({ argv }) => {
  test("changes nothing, here or at the server, when it cannot remove the Sign-in", async () => {
    const { provider, client, config } = await signedIn();
    const file = join(config, "sign-ins", "live.json");
    const allow = await unremovableInTest(file);

    const failed = await client.run(argv);
    const revocationsAfterFailure = revocations(provider);
    const still = await client.run(["list"]);
    await allow();
    const repeated = await client.run(argv);

    expect(revocationsAfterFailure).toBe(0);
    expect(failed.stderr).toContain("Ask the user to make it removable");
    expect(failed.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_applied",
        message: expect.stringContaining(file) as unknown,
        recovery: { strategy: "manual" },
      },
      meta: { warnings: [] },
    });
    expect(still.envelope).toMatchObject({ ok: true });
    expect(repeated.envelope).toMatchObject({ ok: true, meta: { warnings: [] } });
    expect(revocations(provider)).toBe(1);
  });

  test("gives no Run the token any more while the server is asked, and is stopped with a warning", async () => {
    const { provider, client } = await signedIn({ revocation: "hang" });
    const { promise: listening, resolve: interrupts } = Promise.withResolvers<Send>();
    const leaving = client.run(argv, { interrupts });
    await until(() => revocations(provider) === 1);

    const during = await client.run(["list"]);
    const send = await listening;
    send("SIGINT");

    expect(during.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect((await leaving).envelope).toMatchObject({
      ok: true,
      meta: { warnings: [{ code: "REVOKE_FAILED" }] },
    });
  });
});
