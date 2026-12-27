import { mkdir, rm } from "node:fs/promises";

import { describe, expect, test } from "vitest";

import { filesIn, tempDir } from "./tests/files.ts";
import { clientOf, login, setProfile, startService } from "./tests/service.ts";

const LOGOUT = ["self", "auth", "logout"];

describe("self auth logout", () => {
  test("needs --yes, then removes the Sign-in and keeps the Profile", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);

    const unconfirmed = await client.run(LOGOUT);
    const kept = await client.run(["list"]);
    const signedOut = await client.run([...LOGOUT, "--yes"]);
    const after = await client.run(["list"]);
    const listed = await client.run(["self", "profile", "list"]);

    expect(unconfirmed.envelope).toMatchObject({
      error: {
        code: "CONFIRMATION_REQUIRED",
        message: expect.stringContaining("live") as unknown,
      },
    });
    expect(kept.envelope).toMatchObject({ ok: true });
    expect(signedOut.envelope).toMatchObject({
      ok: true,
      data: { profile: "live", removed: true },
    });
    expect(after.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(listed.envelope).toMatchObject({
      data: [{ profile: "live", settings: { url: service.url }, signIn: null }],
    });
  });

  test("succeeds without a Sign-in and without a Profile", async () => {
    const client = clientOf();

    const none = await client.run([...LOGOUT, "--yes"]);
    await setProfile(client, "live", "https://pods.example");
    const signedOut = await client.run([...LOGOUT, "--yes"]);

    expect(none.envelope).toMatchObject({ ok: true, data: { profile: null, removed: false } });
    expect(signedOut.envelope).toMatchObject({
      ok: true,
      data: { profile: "live", removed: false },
    });
  });

  test("signs out only the Profile that was named, and does not choose between two", async () => {
    const service = await startService();
    const client = clientOf();
    for (const name of ["live", "staging"]) {
      await setProfile(client, name, service.url);
      await login(client, ["--profile", name]);
    }

    const unnamed = await client.run([...LOGOUT, "--yes"]);
    await client.run([...LOGOUT, "--profile", "staging", "--yes"]);
    const live = await client.run(["list", "--profile", "live"]);
    const staging = await client.run(["list", "--profile", "staging"]);

    expect(unnamed.envelope).toMatchObject({
      error: { code: "AMBIGUOUS", outcome: "not_started" },
    });
    expect(live.envelope).toMatchObject({ ok: true });
    expect(staging.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
  });
});

describe("self profile delete", () => {
  test("removes the Sign-in too, so a new Profile of that name has none", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);

    await client.run(["self", "profile", "delete", "live", "--yes"]);
    await setProfile(client, "live", service.url);
    const result = await client.run(["list"]);

    expect(result.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
  });

  test("keeps the Profile when it cannot remove the Sign-in", async () => {
    const service = await startService();
    const config = await tempDir();
    const env = { POD_YARD_CONFIG_DIR: config };
    const client = clientOf();
    await client.run(["self", "profile", "set", "live", "--url", service.url], { env });
    const profiles = await filesIn(config);
    await login(client, [], { env });
    const [path = ""] = (await filesIn(config)).filter((file) => !profiles.includes(file));
    await rm(path);
    await mkdir(path);

    const result = await client.run(["self", "profile", "delete", "live", "--yes"], { env });

    expect(result.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining(path) as unknown,
      },
    });
    expect(await filesIn(config)).toEqual(profiles);
  });
});
