import { setTimeout as sleep } from "node:timers/promises";

import { expect, test } from "vitest";

import {
  advised,
  machine,
  type Machine,
  MARLOW,
  REYES,
  show,
  signIn,
  startService,
} from "./airwave.ts";

const TIDES = show("show_tides", "Tide Tables");
const LONG_AFTER_IT_EXPIRED_MS = 1500;

async function machineFor(url: string): Promise<Machine> {
  const airwave = await machine();
  await airwave.succeeds(["self", "profile", "set", "home", "--url", url]);
  return airwave;
}

test("someone who has not signed in is told how, and can do it in the browser", async () => {
  const service = await startService({ marlow: [TIDES] });
  const airwave = await machineFor(service.url);

  const refused = await airwave.fails(["show", "list"]);
  const [, , , ...args] = advised(refused);
  const signedIn = await signIn(airwave, service, { args, as: MARLOW });
  const listed = await airwave.succeeds(["show", "list"]);

  expect(refused).toMatchObject({
    code: "AUTH_REQUIRED",
    outcome: "not_started",
    recovery: { strategy: "manual" },
  });
  expect(advised(refused).slice(0, 3)).toEqual(["self", "auth", "login"]);
  expect(signedIn.data).toMatchObject({ account: { id: MARLOW.id, name: MARLOW.name } });
  expect(listed.data).toEqual([TIDES]);
});

test("the browser on the same machine comes first, and another device is offered too", async () => {
  const service = await startService({ marlow: [], reyes: [TIDES] });
  const airwave = await machineFor(service.url);

  const first = await airwave.succeeds(["self", "auth", "login"]);
  const signedIn = await signIn(airwave, service, { args: ["--method", "device"], as: REYES });
  const listed = await airwave.succeeds(["show", "list"]);

  expect(first.data).toMatchObject({
    link: expect.stringContaining(`${service.url}/authorize?`) as unknown,
  });
  expect(signedIn.data).toMatchObject({ account: { id: REYES.id, name: REYES.name } });
  expect(listed.data).toEqual([TIDES]);
});

test("a token that the person already has signs them in from a file", async () => {
  const service = await startService({ marlow: [TIDES] });
  const airwave = await machineFor(service.url);
  await airwave.write("token.txt", `${MARLOW.token}\n`);

  const signedIn = await airwave.succeeds(["self", "auth", "login", "--token-file", "token.txt"]);
  const listed = await airwave.succeeds(["show", "list"]);

  expect(signedIn.data).toMatchObject({ account: { name: MARLOW.name } });
  expect(listed.data).toEqual([TIDES]);
  expect(airwave.printed()).not.toContain(MARLOW.token);
});

test("a sign-in outlives its token, without the person", async () => {
  const service = await startService(
    { marlow: [TIDES] },
    { signIns: { accessTokenSeconds: [1, 3600] } },
  );
  const airwave = await machineFor(service.url);
  await signIn(airwave, service, { as: MARLOW });

  await sleep(LONG_AFTER_IT_EXPIRED_MS);
  const listed = await airwave.succeeds(["show", "list"]);
  const again = await airwave.succeeds(["show", "get", TIDES.id]);

  expect(listed.data).toEqual([TIDES]);
  expect(again.data).toEqual(TIDES);
  expect(service.renewals()).toBe(1);
});

test("signing out makes the service forget the sign-in", async () => {
  const service = await startService({ marlow: [TIDES] });
  const airwave = await machineFor(service.url);
  await signIn(airwave, service, { as: MARLOW });

  await airwave.succeeds(["self", "auth", "logout", "--yes"]);
  const refused = await airwave.fails(["show", "list"]);

  expect(service.revocations()).toBe(1);
  expect(refused).toMatchObject({ code: "AUTH_REQUIRED", outcome: "not_started" });
});

test("a token that the service refuses asks for a new sign-in", async () => {
  const service = await startService({ marlow: [TIDES] });
  const airwave = await machine();

  const refused = await airwave.fails(["show", "list"], {
    env: { AIRWAVE_URL: service.url, AIRWAVE_TOKEN: "token-from-last-year" },
  });

  expect(refused).toMatchObject({ code: "AUTH_REQUIRED" });
});

test("service status works for someone who has not signed in", async () => {
  const service = await startService({ marlow: [] });
  const airwave = await machineFor(service.url);

  const byName = await airwave.succeeds(["service", "status"]);
  const byVariable = await (
    await machine()
  ).succeeds(["service", "status"], {
    env: { AIRWAVE_URL: service.url },
  });

  expect(byName.data).toEqual({ status: "ok" });
  expect(byVariable.data).toEqual({ status: "ok" });
});
