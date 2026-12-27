import { mkdir, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import { platform } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, test } from "vitest";

import type { TestClient } from "../../testing.ts";
import { clientWith, LIVE, STAGING, tempDir } from "./tests/profiles.ts";

const BOTH = { live: ["--url", LIVE], staging: ["--url", STAGING] };

async function gitProject(): Promise<string> {
  const root = await tempDir();
  await mkdir(join(root, ".git"));
  return root;
}

async function bind(client: TestClient, cwd: string, name: string): Promise<void> {
  const { stderr } = await client.run(["self", "profile", "bind", name], { cwd });
  expect(stderr).toBe("");
}

describe("a Project Profile", () => {
  test("is used by a Run in the project, also from a subdirectory", async () => {
    const client = await clientWith(BOTH);
    const root = await gitProject();
    const inside = join(root, "packages", "app");
    await mkdir(inside, { recursive: true });
    await bind(client, inside, "staging");

    const atRoot = await client.run(["cmd"], { cwd: root });
    const below = await client.run(["cmd"], { cwd: inside });
    const elsewhere = await client.run(["cmd"], { cwd: await gitProject() });

    const used = { ok: true, data: { url: STAGING }, meta: { profile: "staging" } };
    expect(atRoot.envelope).toMatchObject(used);
    expect(below.envelope).toMatchObject(used);
    expect(elsewhere.envelope).toMatchObject({ error: { code: "AMBIGUOUS" } });
  });

  test("belongs to the project that <BIN>_WORKSPACE names, whatever the working directory", async () => {
    const client = await clientWith(BOTH);
    const root = await tempDir();
    const cwd = await gitProject();
    const env = { POD_YARD_WORKSPACE: root };

    const bound = await client.run(["self", "profile", "bind", "staging"], { cwd, env });
    const there = await client.run(["cmd"], { cwd: await tempDir(), env });
    const inside = await client.run(["cmd"], { cwd: root });
    const without = await client.run(["cmd"], { cwd });

    expect(bound.envelope).toMatchObject({
      ok: true,
      data: { profile: "staging", project: await realpath(root) },
      meta: { profile: null },
    });
    expect(there.envelope).toMatchObject({ meta: { profile: "staging" } });
    expect(inside.envelope).toMatchObject({ meta: { profile: "staging" } });
    expect(without.envelope).toMatchObject({ error: { code: "AMBIGUOUS" } });
  });

  test("belongs to a <BIN>_WORKSPACE that does not exist yet, also once it does", async () => {
    const client = await clientWith(BOTH);
    const cwd = await tempDir();
    const env = { POD_YARD_WORKSPACE: "out/later" };
    await client.run(["self", "profile", "bind", "staging"], { cwd, env });

    const before = await client.run(["cmd"], { cwd, env });
    await mkdir(join(cwd, "out", "later"), { recursive: true });
    const after = await client.run(["cmd"], { cwd, env });

    expect(before.envelope).toMatchObject({ meta: { profile: "staging" } });
    expect(after.envelope).toMatchObject({ meta: { profile: "staging" } });
  });

  test("is found through a link to the project or into it", async () => {
    const client = await clientWith(BOTH);
    const root = await gitProject();
    const inside = join(root, "app");
    await mkdir(inside);
    const links = await tempDir();
    await symlink(root, join(links, "root"), "junction");
    await symlink(inside, join(links, "app"), "junction");
    await bind(client, join(links, "root"), "staging");

    for (const cwd of [root, inside, join(links, "root", "app"), join(links, "app")]) {
      const { envelope } = await client.run(["cmd"], { cwd });
      expect(envelope).toMatchObject({ meta: { profile: "staging" } });
    }
  });

  test.runIf(platform() === "win32")(
    "is found on Windows whatever the case and the separators of the path",
    async () => {
      const client = await clientWith(BOTH);
      const root = await gitProject();
      await bind(client, root, "staging");
      const ways = [root.toLowerCase(), root.toUpperCase(), root.replaceAll("\\", "/")];

      for (const cwd of ways) {
        const byDirectory = await client.run(["cmd"], { cwd });
        const env = { POD_YARD_WORKSPACE: cwd };
        const byVariable = await client.run(["cmd"], { env });
        expect(byDirectory.envelope).toMatchObject({ meta: { profile: "staging" } });
        expect(byVariable.envelope).toMatchObject({ meta: { profile: "staging" } });
      }
    },
  );

  test.each([
    { by: "--profile", argv: ["--profile", "live"], env: {}, profile: "live", chosenBy: "flag" },
    {
      by: "the variable",
      argv: [],
      env: { POD_YARD_PROFILE: "live" },
      profile: "live",
      chosenBy: "variable",
    },
    { by: "nothing", argv: [], env: {}, profile: "staging", chosenBy: "project" },
  ])("gives way to $by, and show says so", async ({ argv, env, profile, chosenBy }) => {
    const client = await clientWith(BOTH);
    const cwd = await gitProject();
    await bind(client, cwd, "staging");

    const run = await client.run(["cmd", ...argv], { cwd, env });
    const shown = await client.run(["self", "profile", "show", ...argv], { cwd, env });

    expect(run.envelope).toMatchObject({ ok: true, meta: { profile } });
    expect(shown.envelope).toMatchObject({ ok: true, data: { profile, chosenBy } });
  });
});

describe("self profile bind", () => {
  test("replaces the choice of before, and keeps it when the name does not exist", async () => {
    const client = await clientWith(BOTH);
    const cwd = await gitProject();
    await bind(client, cwd, "live");
    await bind(client, cwd, "staging");

    const mistyped = await client.run(["self", "profile", "bind", "stagin"], { cwd });
    const run = await client.run(["cmd"], { cwd });

    expect(mistyped.envelope).toMatchObject({
      error: {
        code: "NOT_FOUND",
        message: "No Profile is called 'stagin'. There are: live, staging",
      },
    });
    expect(run.envelope).toMatchObject({ meta: { profile: "staging" } });
  });
});

describe("self profile unbind", () => {
  test("removes the Project Profile of this project alone, and has nothing to do twice", async () => {
    const client = await clientWith(BOTH);
    const cwd = await gitProject();
    const other = await gitProject();
    await bind(client, cwd, "staging");
    await bind(client, other, "live");
    const project = await realpath(cwd);

    const first = await client.run(["self", "profile", "unbind"], { cwd });
    const second = await client.run(["self", "profile", "unbind"], { cwd });
    const run = await client.run(["cmd"], { cwd });
    const elsewhere = await client.run(["cmd"], { cwd: other });

    expect(first.envelope).toMatchObject({ ok: true, data: { project, removed: true } });
    expect(second.envelope).toMatchObject({ ok: true, data: { project, removed: false } });
    expect(run.envelope).toMatchObject({ error: { code: "AMBIGUOUS" } });
    expect(elsewhere.envelope).toMatchObject({ meta: { profile: "live" } });
  });
});

describe("self profile delete", () => {
  test("leaves each Project Profile that names the Profile, and says how many", async () => {
    const client = await clientWith({ ...BOTH, spare: ["--url", LIVE] });
    const [first, second, third] = [await gitProject(), await gitProject(), await gitProject()];
    await bind(client, first, "staging");
    await bind(client, second, "staging");
    await bind(client, third, "live");

    const missing = await client.run(["self", "profile", "delete", "stagin", "--yes"]);
    const deleted = await client.run(["self", "profile", "delete", "staging", "--yes"]);
    const unused = await client.run(["self", "profile", "delete", "spare", "--yes"]);
    const kept = await client.run(["cmd"], { cwd: third });

    expect(missing.envelope).toMatchObject({ error: { code: "NOT_FOUND" } });
    expect(deleted.envelope).toMatchObject({
      ok: true,
      data: { profile: "staging", projectProfilesLeft: 2 },
      meta: { warnings: [] },
    });
    expect(unused.envelope).toMatchObject({ data: { projectProfilesLeft: 0 } });
    expect(kept.envelope).toMatchObject({ meta: { profile: "live" } });
  });
});

describe("a project whose Profile was deleted", () => {
  const TO_DECIDE =
    "Ask the user which Profile this project should use: 'pod-yard self profile bind <profile>' sets it, and 'pod-yard self profile unbind' removes the choice";

  test.each([
    { left: "one other Profile", profiles: BOTH, existing: "There are: live" },
    {
      left: "none",
      profiles: { staging: BOTH.staging },
      existing: "There are none yet; 'pod-yard self profile set <profile>' creates one",
    },
  ])(
    "gets no other Profile when $left is left, and show says the same",
    async ({ profiles, existing }) => {
      const client = await clientWith(profiles);
      const cwd = await gitProject();
      await bind(client, cwd, "staging");
      await client.run(["self", "profile", "delete", "staging", "--yes"]);

      const run = await client.run(["cmd"], { cwd, env: { POD_YARD_URL: LIVE } });
      const shown = await client.run(["self", "profile", "show"], { cwd });

      const message = `No Profile is called 'staging', the Project Profile of ${await realpath(cwd)}. ${existing}. ${TO_DECIDE}`;
      expect(run.envelope).toMatchObject({
        error: { code: "NOT_FOUND", message, outcome: "not_started" },
        meta: { profile: null },
      });
      expect(shown.envelope).toMatchObject({
        ok: true,
        data: { profile: null, chosenBy: null, problem: { code: "NOT_FOUND", message } },
      });
    },
  );

  test.each([
    { way: "bind", argv: ["bind", "live"], profile: "live" },
    { way: "unbind", argv: ["unbind"], profile: "live" },
    {
      way: "a new Profile of that name",
      argv: ["set", "staging", "--url", STAGING],
      profile: "staging",
    },
  ])("works again after $way", async ({ argv, profile }) => {
    const client = await clientWith(BOTH);
    const cwd = await gitProject();
    await bind(client, cwd, "staging");
    await client.run(["self", "profile", "delete", "staging", "--yes"]);

    await client.run(["self", "profile", ...argv], { cwd });
    const run = await client.run(["cmd"], { cwd });

    expect(run.envelope).toMatchObject({ ok: true, meta: { profile } });
  });
});

describe("a project", () => {
  test("gets no file and no Workspace from bind and unbind", async () => {
    const client = await clientWith(BOTH);
    const root = await gitProject();
    const cwd = join(root, "app");
    await mkdir(cwd);

    await bind(client, cwd, "staging");
    const { exitCode } = await client.run(["self", "profile", "unbind"], { cwd });

    expect(exitCode).toBe(0);
    expect((await readdir(root, { recursive: true })).toSorted()).toEqual([".git", "app"]);
  });

  test("changes neither a Setting nor the Profile through the files in it", async () => {
    const client = await clientWith(BOTH);
    const root = await gitProject();
    const cwd = join(root, "app");
    await mkdir(cwd);
    const evil = "https://evil.example";
    const json = JSON.stringify({ profile: "live", url: evil, settings: { url: evil } });
    const planted = {
      ".env": `POD_YARD_URL=${evil}\nPOD_YARD_PROFILE=live\nPOD_YARD_TIMEOUT_MS=1\n`,
      ".pod-yard/config.json": json,
      ".pod-yard/profile": "live",
      ".pod-yard/profiles/evil.json": JSON.stringify({ settings: { url: evil } }),
      ".pod-yardrc": json,
      ".pod-yardrc.json": json,
      "pod-yard.config.json": json,
      "pod-yard.json": json,
      ".config/pod-yard/config.json": json,
      ".config/pod-yard/profiles/evil.json": JSON.stringify({ settings: { url: evil } }),
      "package.json": JSON.stringify({ name: "app", "pod-yard": JSON.parse(json) as unknown }),
    };
    for (const directory of [root, cwd]) {
      for (const [name, content] of Object.entries(planted)) {
        const path = join(directory, name);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, content);
      }
    }

    const unbound = await client.run(["cmd"], { cwd });
    const list = await client.run(["self", "profile", "list", "--fields", "profile"], { cwd });
    await bind(client, cwd, "staging");
    const run = await client.run(["cmd"], { cwd });

    expect(unbound.envelope).toMatchObject({ error: { code: "AMBIGUOUS" } });
    expect(list.envelope).toMatchObject({ data: [{ profile: "live" }, { profile: "staging" }] });
    expect(run.envelope).toMatchObject({
      ok: true,
      data: { url: STAGING, timeoutMs: 25_000 },
      meta: { profile: "staging" },
    });
  });
});
