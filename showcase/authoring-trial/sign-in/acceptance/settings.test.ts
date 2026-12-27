import { expect, test } from "vitest";

import { machine, MARLOW, show, startService, textWith } from "./airwave.ts";

const TIDES = show("show_tides", "Tide Tables");
const SOONER_THAN_THE_DEFAULT_MS = 3000;

test("a missing address is for the person to put right, and names the variable", async () => {
  const airwave = await machine();

  const failure = await airwave.fails(["show", "list"], { env: { AIRWAVE_TOKEN: MARLOW.token } });

  expect(failure).toMatchObject({
    code: "USER_ACTION_REQUIRED",
    message: textWith("AIRWAVE_URL"),
    outcome: "not_started",
  });
});

test.each([
  { variable: "AIRWAVE_URL", value: "podcasts" },
  { variable: "AIRWAVE_TIMEOUT_MS", value: "soon" },
  { variable: "AIRWAVE_TIMEOUT_MS", value: "0" },
  { variable: "AIRWAVE_TIMEOUT_MS", value: "1.5" },
])("$variable=$value is for the person to put right", async ({ variable, value }) => {
  const airwave = await machine();
  const service = await startService({ marlow: [TIDES] });

  const failure = await airwave.fails(["show", "list"], {
    env: { AIRWAVE_URL: service.url, AIRWAVE_TOKEN: MARLOW.token, [variable]: value },
  });

  expect(failure).toMatchObject({
    code: "USER_ACTION_REQUIRED",
    message: textWith(variable),
    outcome: "not_started",
  });
});

test("the address and a token are enough in CI", async () => {
  const airwave = await machine();
  const service = await startService({ marlow: [TIDES] });

  const listed = await airwave.succeeds(["show", "list"], {
    env: { AIRWAVE_URL: service.url, AIRWAVE_TOKEN: MARLOW.token },
  });

  expect(listed.data).toEqual([TIDES]);
});

test("AIRWAVE_TIMEOUT_MS limits the wait for a reply", async () => {
  const airwave = await machine();
  const service = await startService(
    { marlow: [TIDES] },
    {
      faults: [
        {
          operation: "listShows",
          call: 1,
          kind: "hold-reply",
          apply: "after",
          holdMs: SOONER_THAN_THE_DEFAULT_MS,
        },
      ],
    },
  );

  const failure = await airwave.fails(["show", "list"], {
    env: { AIRWAVE_URL: service.url, AIRWAVE_TOKEN: MARLOW.token, AIRWAVE_TIMEOUT_MS: "300" },
  });

  expect(failure).toMatchObject({ code: "UNAVAILABLE", details: { cause: "timeout" } });
});

test("the variables can be found out without any of them", async () => {
  const airwave = await machine();

  const context = await airwave.succeeds(["--context"]);

  expect(context.data).toMatchObject({
    environment: {
      AIRWAVE_URL: { required: true },
      AIRWAVE_TIMEOUT_MS: { required: false },
      AIRWAVE_TOKEN: { required: false },
    },
  });
});
