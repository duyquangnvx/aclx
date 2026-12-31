import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, onTestFinished, test } from "vitest";

import type { TestClient } from "../../testing.ts";
import type { Interrupt } from "../host/host.ts";
import { filesIn, tempDir, unremovable } from "./tests/files.ts";
import {
  deviceCli,
  deviceClient,
  FINISH,
  LOGIN,
  LOGOUT,
  type Provider,
  type Script,
  signedInClient,
  startProvider,
  until,
  USER_CODE,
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

  test("removes a Sign-in that it cannot read, and warns that the server was not asked", async () => {
    const { provider, client, config } = await signedIn();
    const file = join(config, "sign-ins", "live.json");
    await writeFile(file, "not a Sign-in");

    const { envelope } = await client.run(argv);

    expect(envelope).toMatchObject({ ok: true, meta: { warnings: [{ code: "REVOKE_FAILED" }] } });
    expect(await filesIn(config)).not.toContain(file);
    expect(revocations(provider)).toBe(0);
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

type Leftover = { readonly provider: Provider; readonly client: TestClient };

async function leftBy(argv: readonly string[]): Promise<Leftover> {
  const { provider, client, config } = await signedIn();
  const allow = await unremovableInTest(join(config, "waiting-sign-ins", "live.json"));
  await client.run(argv);
  await allow();
  return { provider, client };
}

async function leftByAKillBetweenTheRemovals(): Promise<Leftover> {
  const { provider, client, config } = await signedIn();
  const file = join(config, "waiting-sign-ins", "live.json");
  const waiting = await readFile(file);
  await client.run(LOGOUT);
  await writeFile(file, waiting);
  return { provider, client };
}

describe.each([
  { by: "a logout that could not remove it", leave: async () => leftBy(LOGOUT) },
  { by: "a delete that could not remove it", leave: async () => leftBy(DELETE) },
  { by: "a logout that was killed before that", leave: leftByAKillBetweenTheRemovals },
])("the Waiting sign-in of a Sign-in that is gone, left by $by", ({ leave }) => {
  test("is not given out again by login, which starts a new one", async () => {
    const { provider, client } = await leave();

    const login = await client.run(LOGIN);
    provider.approve();
    const finished = await client.run(FINISH);

    expect(login.envelope).toMatchObject({ ok: true, data: { code: `${USER_CODE}-2` } });
    expect(finished.envelope).toMatchObject({ ok: true });
    expect((await client.run(["list"])).envelope).toMatchObject({ ok: true });
  });

  test("ends finish without a request, which says that it was completed", async () => {
    const { provider, client } = await leave();
    const pollsBefore = provider.polls();

    const { envelope } = await client.run(FINISH);

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: expect.stringContaining(
          "The sign-in was completed, and the Profile does not hold it any more",
        ) as unknown,
        recovery: { command: "pod-yard self auth login --profile live" },
      },
    });
    expect(provider.polls()).toBe(pollsBefore);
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
