import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { runBinary } from "./binary.ts";
import { ACCOUNTS, temporaryFolder, TIDE_TABLES } from "./episodes.ts";
import { CLOSED, everyTry, TRIED_MAYBE } from "./faults.ts";
import { META, PACKAGE_ROOT, start, TOKEN } from "./start.ts";

const PASSWORD = "high water at noon";
const PROTECTED = [
  {
    operation: "setListenerPassword",
    token: TOKEN,
    id: "show_tide",
    content: { password: PASSWORD },
  },
];

async function fileWith(text: string): Promise<{ readonly cwd: string; readonly file: string }> {
  const cwd = await temporaryFolder();
  const file = "password.txt";
  await writeFile(join(cwd, file), text);
  return { cwd, file };
}

describe("show protect", () => {
  test("changes nothing without --yes, since it may replace a password nobody can read", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run(
      ["show", "protect", "show_tide", "--password-file", "-"],
      { stdin: PASSWORD },
    );

    expect(envelope).toMatchObject({
      ok: false,
      error: { code: "CONFIRMATION_REQUIRED", outcome: "not_started" },
    });
    expect(exitCode).toBe(2);
    expect(service.writes()).toEqual([]);
  });

  test("sets the password in a file, without the line ending an editor adds", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });
    const { cwd, file } = await fileWith(`${PASSWORD}\n`);

    const { envelope, stdout, exitCode } = await podyard.run(
      ["show", "protect", "show_tide", "--password-file", file, "--yes"],
      { cwd },
    );

    expect(envelope).toEqual({ ok: true, data: TIDE_TABLES, meta: META });
    expect(exitCode).toBe(0);
    expect(stdout).not.toContain(PASSWORD);
    expect(service.writes()).toEqual(PROTECTED);
  });

  test("sets the password it reads from stdin", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope } = await podyard.run(
      ["show", "protect", "show_tide", "--password-file", "-", "--yes"],
      { stdin: `${PASSWORD}\r\n` },
    );

    expect(envelope).toEqual({ ok: true, data: TIDE_TABLES, meta: META });
    expect(service.writes()).toEqual(PROTECTED);
  });

  test.each([
    ["does not exist", "show_none", "NOT_FOUND", "No Show has the ID show_none.", 1],
    [
      "belongs to another account",
      "show_ben",
      "PERMISSION_DENIED",
      "The Show show_ben belongs to another account.",
      3,
    ],
  ])("fails for a Show that %s", async (_, show, code, message, exit) => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, stderr, exitCode } = await podyard.run(
      ["show", "protect", show, "--password-file", "-", "--yes"],
      { stdin: PASSWORD },
    );

    expect(envelope).toMatchObject({
      ok: false,
      error: { code, message, outcome: "not_applied" },
    });
    expect(exitCode).toBe(exit);
    expect(stderr).not.toContain(PASSWORD);
    expect(service.writes()).toEqual([]);
  });

  test("advises to repeat it when the reply is lost, since that changes nothing more", async () => {
    const { podyard } = await start({
      accounts: ACCOUNTS,
      faults: everyTry({ operation: "setListenerPassword", call: 1, kind: "drop-reply" }),
    });

    const { envelope } = await podyard.run(
      "show protect",
      { show: "show_tide", password: PASSWORD },
      { flags: { yes: true } },
    );

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: `${CLOSED}${TRIED_MAYBE}`,
        outcome: "unknown",
        recovery: { strategy: "retry" },
      },
    });
  });
});

async function protectWith(args: readonly string[]) {
  const { service } = await start({ accounts: ACCOUNTS });
  const { stdout, stderr, exitCode } = await runBinary(
    PACKAGE_ROOT,
    ["show", "protect", "show_tide", ...args, "--debug"],
    { PODYARD_URL: service.url, PODYARD_TOKEN: TOKEN },
  );
  expect(service.writes()).toEqual([]);
  expect(stdout).toBe("");
  expect(exitCode).toBe(2);
  return stderr;
}

describe("the built binary keeps a listener password to itself", () => {
  test("when it was given on the command line", async () => {
    const stderr = await protectWith(["--password", PASSWORD]);

    expect(stderr).toContain("--password-file <path|->");
    expect(stderr).not.toContain(PASSWORD);
  });

  test("when it is too short", async () => {
    const { cwd, file } = await fileWith("tide-7");

    const stderr = await protectWith(["--password-file", join(cwd, file)]);

    expect(stderr).toContain("--password-file: Too small");
    expect(stderr).not.toContain("tide-7");
  });
});
