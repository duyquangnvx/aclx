import { assertFail } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";

import { TIDE_TABLES } from "./episodes.ts";
import { ANA, META, start, TOKEN } from "./start.ts";

const NIGHT_TRAINS = { ...TIDE_TABLES, id: "show_night", title: "Night Trains" };
const CREATE = ["show", "create", "--title", "Low Tide", "--description", ""];

const ONLY_THE_TOKEN = { env: { PODYARD_TOKEN: TOKEN } };

type Faults = NonNullable<Parameters<typeof start>[0]>["faults"];

async function twoServices(faultsOfStaging: Faults = []) {
  const { service: live, podyard } = await start({
    accounts: [{ ...ANA, shows: [TIDE_TABLES] }],
  });
  const { service: staging } = await start({
    accounts: [{ ...ANA, shows: [NIGHT_TRAINS] }],
    faults: faultsOfStaging,
  });
  for (const [name, { url }] of Object.entries({ live, staging })) {
    const { stderr } = await podyard.run(["self", "profile", "set", name, "--url", url]);
    expect(stderr).toBe("");
  }
  return { live, staging, podyard };
}

describe("two Podcast services with a Profile each", () => {
  test.each([
    { named: "by --profile", argv: ["--profile", "live"], env: {}, show: TIDE_TABLES },
    { named: "by --profile", argv: ["--profile", "staging"], env: {}, show: NIGHT_TRAINS },
    {
      named: "by the variable",
      argv: [],
      env: { PODYARD_PROFILE: "staging" },
      show: NIGHT_TRAINS,
    },
  ])("answer the read that names one $named in $argv", async ({ argv, env, show }) => {
    const { podyard } = await twoServices();

    const { envelope } = await podyard.run(["show", "list", ...argv], {
      env: { ...ONLY_THE_TOKEN.env, ...env },
    });

    expect(envelope).toMatchObject({ ok: true, data: [{ id: show.id }] });
  });

  test("get only the write that names them", async () => {
    const { live, staging, podyard } = await twoServices();

    const { envelope } = await podyard.run([...CREATE, "--profile", "staging"], ONLY_THE_TOKEN);

    expect(envelope).toMatchObject({ ok: true, meta: { ...META, profile: "staging" } });
    expect(staging.writes()).toHaveLength(1);
    expect(live.writes()).toEqual([]);
  });

  test("get no request from a Run that names neither", async () => {
    const { live, staging, podyard } = await twoServices();

    const { envelope } = await podyard.run(CREATE, ONLY_THE_TOKEN);

    expect(envelope).toMatchObject({
      error: {
        code: "AMBIGUOUS",
        outcome: "not_started",
        details: { candidates: ["live", "staging"] },
      },
      meta: META,
    });
    expect([...live.writes(), ...staging.writes()]).toEqual([]);
  });

  test("get the command that a lost reply suggests where the write went", async () => {
    const { podyard } = await twoServices([
      { operation: "createShow", call: 1, kind: "drop-reply" },
    ]);
    const lost = await podyard.run([...CREATE, "--profile", "staging"], ONLY_THE_TOKEN);
    assertFail(lost, "UNAVAILABLE");
    const { recovery } = lost.envelope.error;
    if (recovery.command === undefined) throw new Error("Expected a suggested command");

    const found = await podyard.run(recovery.argv.slice(1), ONLY_THE_TOKEN);

    expect(recovery.command).toBe("podyard show get --profile staging 'Low Tide'");
    expect(found.envelope).toMatchObject({ ok: true, data: { title: "Low Tide" } });
  });
});
