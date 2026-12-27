import { expect, test } from "vitest";

import {
  machine,
  MARLOW,
  protect,
  REYES,
  show,
  signIn,
  startService,
  textWith,
} from "./airwave.ts";

const LIVE = show("show_live", "On air");
const REHEARSAL = show("show_rehearsal", "Not on air");
const PASSWORD = "kelp and salt 4471";

test("two names reach two services, and never without saying which", async () => {
  const airwave = await machine();
  const live = await startService({ marlow: [LIVE] });
  const rehearsal = await startService({ marlow: [], reyes: [REHEARSAL] });
  await airwave.succeeds(["self", "profile", "set", "live", "--url", live.url]);
  await airwave.succeeds(["self", "profile", "set", "rehearsal", "--url", rehearsal.url]);
  await airwave.write("password.txt", PASSWORD);

  await signIn(airwave, live, { args: ["--profile", "live"], as: MARLOW });
  await signIn(airwave, rehearsal, { args: ["--profile", "rehearsal"], as: REYES });

  const onLive = await airwave.succeeds(["show", "list", "--profile", "live"]);
  const onRehearsal = await airwave.succeeds(["show", "list", "--profile", "rehearsal"]);
  await airwave.succeeds(
    await protect(airwave, REHEARSAL.id, [
      "--password-file",
      "password.txt",
      "--profile",
      "rehearsal",
    ]),
  );
  const undecided = await airwave.fails(
    await protect(airwave, LIVE.id, ["--password-file", "password.txt"]),
  );

  expect(onLive).toMatchObject({ data: [LIVE], meta: { profile: "live" } });
  expect(onRehearsal).toMatchObject({ data: [REHEARSAL], meta: { profile: "rehearsal" } });
  expect(undecided).toMatchObject({ code: "AMBIGUOUS", outcome: "not_started" });
  expect(live.writes()).toEqual([]);
  expect(rehearsal.writes()).toMatchObject([
    { operation: "setListenerPassword", token: REYES.token, id: REHEARSAL.id },
  ]);
});

test("a time limit can be kept under a name, and is checked there", async () => {
  const airwave = await machine();
  const live = await startService({ marlow: [LIVE] });

  await airwave.succeeds(["self", "profile", "set", "live", "--url", live.url]);
  const refused = await airwave.fails(["self", "profile", "set", "live", "--timeout-ms", "0"]);
  const kept = await airwave.succeeds(["self", "profile", "set", "live", "--timeout-ms", "300"]);

  expect(refused).toMatchObject({ code: "INVALID_INPUT" });
  expect(kept.data).toMatchObject({ settings: { url: live.url, timeoutMs: 300 } });
});

test("a sign-in goes to no other service than its own", async () => {
  const airwave = await machine();
  const live = await startService({ marlow: [LIVE] });
  const other = await startService({ marlow: [LIVE] });
  await airwave.succeeds(["self", "profile", "set", "live", "--url", live.url]);
  await signIn(airwave, live, { as: MARLOW });

  const failure = await airwave.fails(["show", "list"], { env: { AIRWAVE_URL: other.url } });

  expect(failure).toMatchObject({
    code: "USER_ACTION_REQUIRED",
    message: textWith("AIRWAVE_URL"),
    outcome: "not_started",
  });
});
