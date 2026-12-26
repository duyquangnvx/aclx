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

const LOGIN = ["self", "auth", "login"];
const FINISH = ["self", "auth", "finish"];
const LIST = ["show", "list"];

const ACCOUNT = { id: "account_ana", name: "Ana" };
const OWNER = { ...ANA, ...ACCOUNT, shows: [TIDE_TABLES] };

const TRY_AGAIN_MS = 50;

const waitingSchema = z.object({ data: z.object({ link: z.string() }) });

function linkIn(envelope: unknown): string {
  return waitingSchema.parse(envelope).data.link;
}

async function reload(address: string): Promise<string> {
  for (;;) {
    try {
      return await (await fetch(address)).text();
    } catch {
      await new Promise((resolve) => {
        setTimeout(resolve, TRY_AGAIN_MS);
      });
    }
  }
}

type Setup = {
  readonly service: PodcastService;
  readonly run: (argv: readonly string[]) => Promise<RunResult>;
};

async function live(faults: PodcastServiceOptions["faults"] = []): Promise<Setup> {
  const { service, podyard } = await start({ accounts: [OWNER], faults });
  const run: Setup["run"] = async (argv) => podyard.run(argv, { env: {} });
  await run(["self", "profile", "set", "live", "--url", service.url]);
  return { service, run };
}

describe("podyard in the browser", () => {
  test("signs in from the link to the first command, and out again at the service", async () => {
    const { service, run } = await live();

    const started = await run(LOGIN);
    const early = await run([...FINISH, "--timeout", "300ms"]);
    const address = service.approve(linkIn(started.envelope), TOKEN);
    const [finished, page] = await Promise.all([run(FINISH), reload(address)]);
    const listed = await run(LIST);
    const signedOut = await run(["self", "auth", "logout", "--yes"]);

    expect(started.envelope).toMatchObject({
      ok: true,
      data: {
        profile: "live",
        link: expect.stringContaining(`${service.url}/authorize?`) as unknown,
        instructions: expect.stringContaining("on the machine that runs podyard") as unknown,
      },
      next: { command: "podyard self auth finish --profile live" },
    });
    expect(early.envelope).toMatchObject({
      error: { code: "DEADLINE_EXCEEDED", recovery: { strategy: "retry" } },
    });
    expect(page).toContain("podyard has your approval");
    expect(finished.envelope).toEqual({
      ok: true,
      data: { profile: "live", server: service.url, account: ACCOUNT },
      meta: { ...META, profile: "live" },
    });
    expect(listed.envelope).toMatchObject({ ok: true, data: [{ id: TIDE_TABLES.id }] });
    expect(signedOut.envelope).toMatchObject({ data: { removed: true }, meta: { warnings: [] } });
    expect(service.revocations()).toBe(1);
  });

  test.each<{
    readonly kind: "send-wrong-iss" | "omit-iss" | "deny-sign-in";
    readonly says: string;
  }>([
    { kind: "send-wrong-iss", says: "another server" },
    { kind: "omit-iss", says: "another server" },
    { kind: "deny-sign-in", says: "denied" },
  ])("needs a new sign-in after the fault $kind", async ({ kind, says }) => {
    const { service, run } = await live([{ operation: "answerBrowserSignIn", call: 1, kind }]);
    const address = service.approve(linkIn((await run(LOGIN)).envelope), TOKEN);

    const [refused, page] = await Promise.all([run(FINISH), reload(address)]);
    const anew = service.approve(linkIn((await run(LOGIN)).envelope), TOKEN);
    const [finished] = await Promise.all([run(FINISH), reload(anew)]);

    expect(refused.envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: expect.stringContaining(says) as unknown,
        recovery: { strategy: "manual", command: "podyard self auth login --profile live" },
      },
    });
    expect(page).not.toContain("has your approval");
    expect(finished.envelope).toMatchObject({ ok: true, data: { account: ACCOUNT } });
  });

  test("needs a new sign-in when the approval came too late to be used", async () => {
    const { service, run } = await live([
      { operation: "answerBrowserSignIn", call: 1, kind: "expire-sign-in" },
    ]);
    const address = service.approve(linkIn((await run(LOGIN)).envelope), TOKEN);

    const [finished] = await Promise.all([run(FINISH), reload(address)]);

    expect(finished.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
  });

  test("still signs in without a new approval when the service was down for the code", async () => {
    const { service, run } = await live([
      { operation: "redeemCode", call: 1, kind: "be-unavailable" },
    ]);
    const address = service.approve(linkIn((await run(LOGIN)).envelope), TOKEN);

    const [failed] = await Promise.all([run(FINISH), reload(address)]);
    const finished = await run(FINISH);

    expect(failed.envelope).toMatchObject({
      error: { code: "UNAVAILABLE", recovery: { strategy: "retry" } },
    });
    expect(finished.envelope).toMatchObject({ ok: true, data: { account: ACCOUNT } });
  });
});

test("two processes of the built binary finish one sign-in, and the browser gets its page", async () => {
  const { service } = await start({ accounts: [OWNER] });
  const folder = await mkdtemp(join(tmpdir(), "podyard-browser-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const env = { PODYARD_CONFIG_DIR: join(folder, "config") };
  const started = await runBinary(PACKAGE_ROOT, LOGIN, { ...env, PODYARD_URL: service.url });
  const address = service.approve(linkIn(JSON.parse(started.stdout)), TOKEN);

  const both = Promise.all([
    runBinary(PACKAGE_ROOT, FINISH, env),
    runBinary(PACKAGE_ROOT, FINISH, env),
  ]);
  const page = await reload(address);

  expect(page).toContain("</html>");
  for (const { stdout, stderr } of await both) {
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toMatchObject({ data: { profile: "default", account: ACCOUNT } });
  }
}, 20_000);
