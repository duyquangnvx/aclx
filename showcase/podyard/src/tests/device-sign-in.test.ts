import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { RunResult } from "@aclx/core/testing";
import type { PodcastService, PodcastServiceOptions } from "@aclx/podcast-service";
import { describe, expect, onTestFinished, test } from "vitest";
import { z } from "zod";

import { runBinary } from "./binary.ts";
import { TIDE_TABLES } from "./episodes.ts";
import { ANA, META, PACKAGE_ROOT, start, TOKEN } from "./start.ts";

const LOGIN = ["self", "auth", "login", "--method", "device"];
const FINISH = ["self", "auth", "finish"];
const LIST = ["show", "list"];

const ACCOUNT = { id: "account_ana", name: "Ana" };
const OWNER = { ...ANA, ...ACCOUNT, shows: [TIDE_TABLES] };

const waitingSchema = z.object({ data: z.object({ link: z.string(), code: z.string() }) });

type Setup = {
  readonly service: PodcastService;
  readonly run: (argv: readonly string[]) => Promise<RunResult>;
};

async function live(faults: PodcastServiceOptions["faults"] = []): Promise<Setup> {
  const { service, podyard } = await start({
    accounts: [OWNER],
    faults,
    signIns: { pollSeconds: 0.05 },
  });
  const run: Setup["run"] = async (argv) => podyard.run(argv, { env: {} });
  await run(["self", "profile", "set", "live", "--url", `${service.url}/`]);
  return { service, run };
}

function linkIn({ envelope }: RunResult): string {
  return waitingSchema.parse(envelope).data.link;
}

describe("podyard with a device code", () => {
  test("signs in from the link to the first command, and out again at the service", async () => {
    const { service, run } = await live();

    const started = await run(LOGIN);
    const early = await run([...FINISH, "--timeout", "300ms"]);
    service.approve(linkIn(started), TOKEN);
    const finished = await run(FINISH);
    const listed = await run(LIST);
    const signedOut = await run(["self", "auth", "logout", "--yes"]);
    const after = await run(LIST);

    expect(started.envelope).toMatchObject({
      ok: true,
      data: {
        profile: "live",
        link: expect.stringContaining(service.url) as unknown,
        shortLink: `${service.url}/device`,
        code: expect.stringMatching(/^[A-Z]{4}-[A-Z]{4}$/v) as unknown,
      },
      next: { command: "podyard self auth finish --profile live" },
    });
    expect(early.envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", recovery: { strategy: "retry" } },
    });
    expect(finished.envelope).toEqual({
      ok: true,
      data: { profile: "live", server: `${service.url}/`, account: ACCOUNT },
      meta: { ...META, profile: "live" },
    });
    expect(listed.envelope).toMatchObject({ ok: true, data: [{ id: TIDE_TABLES.id }] });
    expect(signedOut.envelope).toMatchObject({ data: { removed: true }, meta: { warnings: [] } });
    expect(service.revocations()).toBe(1);
    expect(after.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
  });

  test("ends the sign-in at the service when its Profile is deleted", async () => {
    const { service, run } = await live();
    service.approve(linkIn(await run(LOGIN)), TOKEN);
    await run(FINISH);

    await run(["self", "profile", "delete", "live", "--yes"]);

    expect(service.revocations()).toBe(1);
  });

  test("signs out here and warns when the service does not answer", async () => {
    const { service, run } = await live([
      { operation: "revokeToken", call: 1, kind: "be-unavailable" },
    ]);
    service.approve(linkIn(await run(LOGIN)), TOKEN);
    await run(FINISH);

    const signedOut = await run(["self", "auth", "logout", "--yes"]);
    const after = await run(LIST);

    expect(signedOut.envelope).toMatchObject({
      ok: true,
      data: { removed: true },
      meta: { warnings: [{ code: "REVOKE_FAILED" }] },
    });
    expect(service.revocations()).toBe(0);
    expect(after.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
  });

  test("needs a new sign-in when the user denies it", async () => {
    const { service, run } = await live();
    const started = await run(LOGIN);
    service.deny(linkIn(started));

    const finished = await run(FINISH);
    const again = await run(LOGIN);

    expect(finished.envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: expect.stringContaining("denied") as unknown,
        recovery: {
          strategy: "manual",
          command: "podyard self auth login --profile live --method device",
        },
      },
    });
    expect(linkIn(again)).not.toBe(linkIn(started));
  });

  test.each<{ readonly kind: "deny-sign-in" | "expire-sign-in"; readonly says: string }>([
    { kind: "deny-sign-in", says: "denied" },
    { kind: "expire-sign-in", says: "time to approve" },
  ])("needs a new sign-in after the fault $kind", async ({ kind, says }) => {
    const { run } = await live([{ operation: "pollDeviceSignIn", call: 1, kind }]);
    await run(LOGIN);

    const finished = await run(FINISH);

    expect(finished.envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", message: expect.stringContaining(says) as unknown },
    });
  });

  test("asks less often after a slow_down, and still signs in", async () => {
    const { service, run } = await live([
      { operation: "pollDeviceSignIn", call: 1, kind: "slow-down" },
    ]);
    service.approve(linkIn(await run(LOGIN)), TOKEN);

    const startedAt = performance.now();
    const finished = await run(FINISH);

    expect(finished.envelope).toMatchObject({ ok: true, data: { account: ACCOUNT } });
    expect(performance.now() - startedAt).toBeGreaterThan(5000);
  }, 20_000);

  test("sends nothing to a service whose metadata names another issuer", async () => {
    const { run } = await live([{ operation: "getMetadata", call: 1, kind: "send-wrong-issuer" }]);

    const refused = await run(LOGIN);
    const started = await run(LOGIN);

    expect(refused.envelope).toMatchObject({
      error: { code: "USER_ACTION_REQUIRED", outcome: "not_applied" },
    });
    expect(started.envelope).toMatchObject({ ok: true });
  });

  test("still signs in when a reply to finish is lost before the approval", async () => {
    const { service, run } = await live([
      { operation: "pollDeviceSignIn", call: 1, kind: "drop-reply" },
    ]);
    const started = await run(LOGIN);

    const failed = await run(FINISH);
    service.approve(linkIn(started), TOKEN);
    const finished = await run(FINISH);

    expect(failed.envelope).toMatchObject({
      error: { code: "UNAVAILABLE", recovery: { strategy: "retry" } },
    });
    expect(finished.envelope).toMatchObject({ ok: true });
  });
});

test("two processes of the built binary finish one sign-in at once", async () => {
  const { service } = await start({ accounts: [OWNER], signIns: { pollSeconds: 0.5 } });
  const folder = await mkdtemp(join(tmpdir(), "podyard-device-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const env = { PODYARD_CONFIG_DIR: join(folder, "config") };
  const started = await runBinary(PACKAGE_ROOT, LOGIN, { ...env, PODYARD_URL: service.url });
  const { data } = waitingSchema.parse(JSON.parse(started.stdout));

  const both = Promise.all([
    runBinary(PACKAGE_ROOT, FINISH, env),
    runBinary(PACKAGE_ROOT, FINISH, env),
  ]);
  service.approve(data.link, TOKEN);

  for (const { stdout, stderr } of await both) {
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toMatchObject({ data: { profile: "default", account: ACCOUNT } });
  }
}, 20_000);
