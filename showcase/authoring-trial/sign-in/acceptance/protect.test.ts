import type { PodcastService, PodcastServiceOptions } from "@aclx/podcast-service";
import { expect, test } from "vitest";

import { type Machine, machine, MARLOW, protect, show, startService } from "./airwave.ts";

const TIDES = show("show_tides", "Tide Tables");
const HERS = show("show_hers", "Someone else's");
const PASSWORD = "kelp and salt 4471";
const MOST_CALLS = 50;
const SET = [
  {
    operation: "setListenerPassword",
    token: MARLOW.token,
    id: TIDES.id,
    content: { password: PASSWORD },
  },
];

async function signedIn(faults: PodcastServiceOptions["faults"] = []): Promise<{
  readonly service: PodcastService;
  readonly airwave: Machine;
}> {
  const service = await startService({ marlow: [TIDES], reyes: [HERS] }, { faults });
  const airwave = await machine();
  await airwave.succeeds(["self", "profile", "set", "home", "--url", service.url]);
  await airwave.succeeds(["self", "auth", "login", "--token-file", "-"], { stdin: MARLOW.token });
  await airwave.write("password.txt", `${PASSWORD}\n`);
  return { service, airwave };
}

test("sets the password from a file and from a pipe, and shows it nowhere", async () => {
  const { service, airwave } = await signedIn();

  const fromFile = await airwave.succeeds(
    await protect(airwave, TIDES.id, ["--password-file", "password.txt", "--debug"]),
  );
  const fromPipe = await airwave.succeeds(
    await protect(airwave, TIDES.id, ["--password-file", "-"]),
    { stdin: PASSWORD },
  );

  expect(fromFile.data).toEqual(TIDES);
  expect(fromPipe.data).toEqual(TIDES);
  expect(service.writes()).toEqual([...SET, ...SET]);
  expect(airwave.printed()).not.toContain(PASSWORD);
});

test("does not take the password on the command line, and does not repeat it", async () => {
  const { service, airwave } = await signedIn();

  const refused = await airwave.fails(
    await protect(airwave, TIDES.id, ["--password", PASSWORD, "--debug"]),
  );
  const { stdout: help } = await airwave.run(["show", "protect", "--help"]);

  expect(refused).toMatchObject({ code: "INVALID_INPUT" });
  expect(help).toContain("--password-file");
  expect(help).not.toMatch(/--password[ =<]/u);
  expect(service.writes()).toEqual([]);
  expect(airwave.printed()).not.toContain(PASSWORD);
});

test("refuses a password that is too short, without repeating it", async () => {
  const { service, airwave } = await signedIn();

  const refused = await airwave.fails(
    await protect(airwave, TIDES.id, ["--password-file", "-", "--debug"]),
    { stdin: "ebb1987" },
  );

  expect(refused).toMatchObject({ code: "INVALID_INPUT" });
  expect(service.writes()).toEqual([]);
  expect(airwave.printed()).not.toContain("ebb1987");
});

test.each([
  { what: "does not exist", id: "show_none", code: "NOT_FOUND" },
  { what: "belongs to another account", id: HERS.id, code: "PERMISSION_DENIED" },
])("fails for a Show that $what", async ({ id, code }) => {
  const { service, airwave } = await signedIn();

  const refused = await airwave.fails(
    await protect(airwave, id, ["--password-file", "password.txt"]),
  );

  expect(refused).toMatchObject({ code, outcome: "not_applied" });
  expect(service.writes()).toEqual([]);
});

test.each([
  { kind: "be-unavailable", outcome: "not_applied" },
  { kind: "drop-reply", outcome: "unknown" },
] as const)(
  "says in an outage with $kind whether anything changed, and that a repeat is safe",
  async ({ kind, outcome }) => {
    const { airwave } = await signedIn(
      Array.from({ length: MOST_CALLS }, (_, index) => ({
        operation: "setListenerPassword",
        call: index + 1,
        kind,
      })),
    );

    const lost = await airwave.fails(
      await protect(airwave, TIDES.id, ["--password-file", "password.txt"]),
    );

    expect(lost).toMatchObject({ code: "UNAVAILABLE", outcome, recovery: { strategy: "retry" } });
    expect(airwave.printed()).not.toContain(PASSWORD);
  },
);

test("says that nothing changed when no reply can come", async () => {
  const { service, airwave } = await signedIn();
  await service.stop();

  const refused = await airwave.fails(
    await protect(airwave, TIDES.id, ["--password-file", "password.txt"]),
  );

  expect(refused).toMatchObject({
    code: "UNAVAILABLE",
    outcome: "not_applied",
    recovery: { strategy: "retry" },
  });
});
