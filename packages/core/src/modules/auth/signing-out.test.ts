import { join } from "node:path";

import { describe, expect, onTestFinished, test } from "vitest";

import type { TestClient } from "../../testing.ts";
import type { Interrupt } from "../host/host.ts";
import { tempDir, unremovable } from "./tests/files.ts";
import {
  deviceCli,
  deviceClient,
  LOGIN,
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

  test("is partial when only the Waiting sign-in cannot be removed, and ends the Sign-in at the server", async () => {
    const { provider, client, config } = await signedIn({ revocation: { status: 503, body: {} } });
    await client.run(LOGIN);
    const file = join(config, "waiting-sign-ins", "live.json");
    const allow = await unremovableInTest(file);

    const failed = await client.run(argv);
    const list = await client.run(["list"]);
    await allow();
    const repeated = await client.run(argv);

    expect(failed.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "partial",
        message: expect.stringContaining(
          `The Profile is signed out. Could not remove ${file}`,
        ) as unknown,
      },
      meta: { warnings: [{ code: "REVOKE_FAILED" }] },
    });
    expect(revocations(provider)).toBe(1);
    expect(list.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(repeated.envelope).toMatchObject({ ok: true, meta: { warnings: [] } });
  });

  test("changes nothing when there is only a Waiting sign-in and it cannot be removed", async () => {
    const config = await tempDir();
    const options = { env: { POD_YARD_CONFIG_DIR: config } };
    const client = await deviceClient(await startProvider(), deviceCli(), options);
    await client.run(LOGIN);
    await unremovableInTest(join(config, "waiting-sign-ins", "live.json"));

    const { envelope } = await client.run(argv);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_applied",
        message: expect.stringMatching(/^Could not remove /v) as unknown,
      },
    });
  });
});

describe("self profile delete that cannot remove the Profile", () => {
  test("is partial after it removed the Sign-in, keeps the warning, and a repeat finishes it", async () => {
    const { client, config } = await signedIn({ revocation: { status: 503, body: {} } });
    const file = join(config, "profiles", "live.json");
    const allow = await unremovableInTest(file);

    const failed = await client.run(DELETE);
    const listed = await client.run(["self", "profile", "list"]);
    await allow();
    const repeated = await client.run(DELETE);

    expect(failed.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "partial",
        message: expect.stringContaining(
          `The Profile is signed out. Could not remove ${file}`,
        ) as unknown,
      },
      meta: { warnings: [{ code: "REVOKE_FAILED" }] },
    });
    expect(listed.envelope).toMatchObject({ data: [{ profile: "live", signIn: null }] });
    expect(repeated.envelope).toMatchObject({ ok: true, meta: { warnings: [] } });
  });

  test.each([
    { before: "it removed a Waiting sign-in", setUp: [LOGIN], outcome: "partial" },
    { before: "it found nothing else to remove", setUp: [], outcome: "not_applied" },
  ])("is $outcome when $before", async ({ setUp, outcome }) => {
    const config = await tempDir();
    const options = { env: { POD_YARD_CONFIG_DIR: config } };
    const client = await deviceClient(await startProvider(), deviceCli(), options);
    for (const argv of setUp) await client.run(argv);
    await unremovableInTest(join(config, "profiles", "live.json"));

    const { envelope } = await client.run(DELETE);

    expect(envelope).toMatchObject({ error: { code: "USER_ACTION_REQUIRED", outcome } });
  });
});
