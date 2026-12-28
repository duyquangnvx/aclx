import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, onTestFinished, test } from "vitest";

import { runBinary } from "./binary.ts";
import { TIDE_TABLES } from "./episodes.ts";
import { ANA, META, PACKAGE_ROOT, signIn, start, TOKEN } from "./start.ts";

const NO_VARIABLES = { env: {} };
const LIST = ["show", "list"];

const ACCOUNT = { id: "account_ana", name: "Ana" };
const OWNER = { ...ANA, ...ACCOUNT, shows: [TIDE_TABLES] };

describe("podyard with a stored token", () => {
  test("says whose it is and uses it until it signs out", async () => {
    const { service, podyard } = await start({ accounts: [OWNER] });
    await podyard.run(["self", "profile", "set", "live", "--url", service.url], NO_VARIABLES);

    const before = await podyard.run(LIST, NO_VARIABLES);
    const signedIn = await signIn(podyard, "live");
    const listed = await podyard.run(LIST, NO_VARIABLES);
    const signedOut = await podyard.run(["self", "auth", "logout", "--yes"], NO_VARIABLES);
    const after = await podyard.run(LIST, NO_VARIABLES);

    expect(signedIn.envelope).toEqual({
      ok: true,
      data: { profile: "live", server: service.url, account: ACCOUNT },
      meta: { ...META, profile: "live" },
    });
    expect(listed.envelope).toMatchObject({ ok: true, data: [{ id: TIDE_TABLES.id }] });
    expect(signedOut.envelope).toMatchObject({ data: { profile: "live", removed: true } });
    for (const { envelope } of [before, after]) {
      expect(envelope).toMatchObject({
        error: {
          code: "AUTH_REQUIRED",
          outcome: "not_started",
          recovery: { strategy: "manual", command: "podyard self auth login --profile live" },
        },
      });
    }
  });

  test("keeps it when the service rejects it, and warns when that happens at once", async () => {
    const { service, podyard } = await start({ accounts: [OWNER] });
    await podyard.run(["self", "profile", "set", "live", "--url", service.url], NO_VARIABLES);

    const signedIn = await signIn(podyard, "live", "token-old");
    const first = await podyard.run(LIST, NO_VARIABLES);
    const second = await podyard.run(LIST, NO_VARIABLES);

    expect(signedIn.envelope).toMatchObject({
      ok: true,
      data: { account: null },
      meta: { warnings: [{ code: "IDENTIFY_FAILED" }] },
    });
    for (const { envelope } of [first, second]) {
      expect(envelope).toMatchObject({
        error: {
          code: "AUTH_REQUIRED",
          outcome: "not_applied",
          recovery: { strategy: "manual", command: "podyard self auth login --profile live" },
        },
      });
    }
  });
});

test("the built binary signs in with a file and stays signed in", async () => {
  const { service } = await start({ accounts: [OWNER] });
  const folder = await mkdtemp(join(tmpdir(), "podyard-sign-in-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const file = join(folder, "token.txt");
  await writeFile(file, `${TOKEN}\n`);
  const env = { PODYARD_CONFIG_DIR: join(folder, "config") };

  const signedIn = await runBinary(PACKAGE_ROOT, ["self", "auth", "login", "--token-file", file], {
    ...env,
    PODYARD_URL: service.url,
  });
  const listed = await runBinary(PACKAGE_ROOT, LIST, env);

  expect(signedIn).toMatchObject({ exitCode: 0, stderr: "" });
  expect(signedIn.stdout).not.toContain(TOKEN);
  expect(JSON.parse(signedIn.stdout)).toMatchObject({
    data: { profile: "default", server: service.url, account: ACCOUNT },
  });
  expect(JSON.parse(listed.stdout)).toMatchObject({
    ok: true,
    data: [{ id: TIDE_TABLES.id }],
    meta: { profile: "default" },
  });
});
