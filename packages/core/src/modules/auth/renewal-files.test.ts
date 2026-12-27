import { chmod, mkdir, readdir, rm } from "node:fs/promises";
import { platform } from "node:os";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import type { TestClient } from "../../testing.ts";
import { tempDir, unremovable } from "./tests/files.ts";
import {
  deviceCli,
  oauthError,
  type Provider,
  type Script,
  signedInClient,
  startProvider,
} from "./tests/provider.ts";

const NOW = Date.UTC(2026, 0, 1);
const LIFETIME_MS = 3_600_000;
const EXPIRED = { now: NOW + 2 * LIFETIME_MS };
const ABOUT_TO_EXPIRE = { now: NOW + LIFETIME_MS - 10_000 };

const ON_WINDOWS = platform() === "win32";
const READ_ONLY = 0o500;
const WRITABLE = 0o700;
const READ_ONLY_FILE = 0o400;
const WRITABLE_FILE = 0o600;

type SignedIn = {
  readonly provider: Provider;
  readonly client: TestClient;
  readonly config: string;
  readonly file: string;
};

async function signedInWithFile(script: Script = {}, directory?: string): Promise<SignedIn> {
  const config = directory ?? (await tempDir());
  const provider = await startProvider(script);
  const env = { POD_YARD_CONFIG_DIR: config };
  const client = await signedInClient(provider, deviceCli(), { env });
  return { provider, client, config, file: join(config, "sign-ins", "live.json") };
}

describe("a renewal whose result cannot be stored", () => {
  test.skipIf(ON_WINDOWS)(
    "is not sent when the new tokens could not be written, and the token is used while it is live",
    async () => {
      const config = await tempDir();
      const provider = await startProvider();
      const client = await signedInClient(provider, deviceCli(), {
        env: { POD_YARD_CONFIG_DIR: config },
      });
      const signIns = join(config, "sign-ins");
      await chmod(signIns, READ_ONLY);

      const live = await client.run(["list"], ABOUT_TO_EXPIRE);
      const expired = await client.run(["list"], EXPIRED);
      await chmod(signIns, WRITABLE);
      const renewals = provider.renewals();
      const writable = await client.run(["list"], EXPIRED);

      expect(live.envelope).toMatchObject({ ok: true });
      expect(expired.envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining(signIns) as unknown,
          outcome: "not_started",
          recovery: { strategy: "manual" },
        },
      });
      expect(renewals).toBe(0);
      expect(writable.envelope).toMatchObject({ ok: true });
    },
  );

  test("costs no Sign-in when its file is read-only", async () => {
    const { client, file } = await signedInWithFile();
    await chmod(file, READ_ONLY_FILE);

    const live = await client.run(["list"], ABOUT_TO_EXPIRE);
    await client.run(["list"], EXPIRED);
    await chmod(file, WRITABLE_FILE);
    const later = await client.run(["list"], EXPIRED);

    expect(live.envelope).toMatchObject({ ok: true });
    expect(later.envelope).toMatchObject({ ok: true });
  });

  test.skipIf(ON_WINDOWS)(
    "is sent and stored when the system replaces the read-only file of the Sign-in",
    async () => {
      const { provider, client, file } = await signedInWithFile();
      await chmod(file, READ_ONLY_FILE);

      const renewed = await client.run(["list"], EXPIRED);
      const after = await client.run(["list"], EXPIRED);

      expect(renewed.envelope).toMatchObject({ ok: true });
      expect(after.envelope).toMatchObject({ ok: true });
      expect(provider.renewals()).toBe(1);
    },
  );

  test.runIf(ON_WINDOWS)(
    "is not sent when the system does not replace the read-only file of the Sign-in",
    async () => {
      const { provider, client, file } = await signedInWithFile();
      await chmod(file, READ_ONLY_FILE);

      const { envelope } = await client.run(["list"], EXPIRED);
      await chmod(file, WRITABLE_FILE);

      expect(envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining(file) as unknown,
          outcome: "not_started",
          recovery: { strategy: "manual" },
        },
      });
      expect(provider.renewals()).toBe(0);
    },
  );

  test("is not sent when the file of its lock is read-only, and the token is used while it is live", async () => {
    const { provider, client, config } = await signedInWithFile();
    const lock = join(config, "sign-in-turns", "live.lock");
    await chmod(lock, READ_ONLY_FILE);

    const live = await client.run(["list"], ABOUT_TO_EXPIRE);
    const expired = await Promise.all([
      client.run(["list"], EXPIRED),
      client.run(["list"], EXPIRED),
    ]);
    const renewals = provider.renewals();
    await chmod(lock, WRITABLE_FILE);
    const writable = await client.run(["list"], EXPIRED);

    expect(live.envelope).toMatchObject({ ok: true });
    for (const { envelope } of expired) {
      expect(envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining(`Could not write ${lock}`) as unknown,
          outcome: "not_started",
          recovery: { strategy: "manual" },
        },
      });
    }
    expect(renewals).toBe(0);
    expect(writable.envelope).toMatchObject({ ok: true });
  });
});

describe("the files of a Sign-in that the server has ended", () => {
  test("are named when the one with the tokens cannot be removed", async () => {
    const config = await tempDir();
    const file = join(config, "sign-ins", "live.json");
    const undo: (() => Promise<void>)[] = [];
    const { client } = await signedInWithFile(
      {
        renewal: async () => {
          undo.push(await unremovable(file));
          return oauthError("invalid_grant");
        },
      },
      config,
    );

    const { envelope } = await client.run(["list"], EXPIRED);
    for (const allow of undo) await allow();

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringMatching(
          /^The server has ended the sign-in of the Profile 'live'\. Could not remove .+live\.json/v,
        ) as unknown,
        outcome: "not_started",
      },
    });
  });

  test("are named when the one of what waited cannot be read, and the tokens are removed", async () => {
    const config = await tempDir();
    const directory = join(config, "waiting-sign-ins", "progress");
    const { client, provider } = await signedInWithFile(
      {
        renewal: async () => {
          for (const name of await readdir(directory)) {
            await rm(join(directory, name));
            await mkdir(join(directory, name));
          }
          return oauthError("invalid_grant");
        },
      },
      config,
    );

    const ended = await client.run(["list"], EXPIRED);
    const next = await client.run(["list"], EXPIRED);

    expect(ended.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining(directory) as unknown,
      },
    });
    expect(next.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(provider.renewals()).toBe(1);
  });
});
