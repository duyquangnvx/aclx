import { assertFail } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";

import { TIDE_TABLES } from "./episodes.ts";
import { ANA, META, signIn, start } from "./start.ts";

const NIGHT_TRAINS = { ...TIDE_TABLES, id: "show_night", title: "Night Trains" };
const CREATE = ["show", "create", "--title", "Low Tide", "--description", ""];

const NO_VARIABLES = { env: {} };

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
    await podyard.run(["self", "profile", "set", name, "--url", url], NO_VARIABLES);
    expect((await signIn(podyard, name)).stderr).toBe("");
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

    const { envelope } = await podyard.run(["show", "list", ...argv], { env });

    expect(envelope).toMatchObject({ ok: true, data: [{ id: show.id }] });
  });

  test("get only the write that names them", async () => {
    const { live, staging, podyard } = await twoServices();

    const { envelope } = await podyard.run([...CREATE, "--profile", "staging"], NO_VARIABLES);

    expect(envelope).toMatchObject({ ok: true, meta: { ...META, profile: "staging" } });
    expect(staging.writes()).toHaveLength(1);
    expect(live.writes()).toEqual([]);
  });

  test("get no request from a Run that names neither", async () => {
    const { live, staging, podyard } = await twoServices();

    const { envelope } = await podyard.run(CREATE, NO_VARIABLES);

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

  test("get no write from the project of a deleted Profile until the user chose another", async () => {
    const { live, podyard } = await twoServices();
    await podyard.run(["self", "profile", "bind", "staging"], NO_VARIABLES);

    const deleted = await podyard.run(
      ["self", "profile", "delete", "staging", "--yes"],
      NO_VARIABLES,
    );
    const refused = await podyard.run(CREATE, NO_VARIABLES);
    const before = live.writes().length;
    await podyard.run(["self", "profile", "bind", "live"], NO_VARIABLES);
    const created = await podyard.run(CREATE, NO_VARIABLES);

    expect(deleted.envelope).toMatchObject({ data: { projectProfilesLeft: 1 } });
    expect(refused.envelope).toMatchObject({
      error: { code: "NOT_FOUND", outcome: "not_started" },
      meta: META,
    });
    expect(before).toBe(0);
    expect(created.envelope).toMatchObject({ ok: true, meta: { profile: "live" } });
  });

  test("get the command that a lost reply suggests where the write went", async () => {
    const { podyard } = await twoServices([
      { operation: "createShow", call: 1, kind: "drop-reply" },
    ]);
    const lost = await podyard.run([...CREATE, "--profile", "staging"], NO_VARIABLES);
    assertFail(lost, "UNAVAILABLE");
    const { recovery } = lost.envelope.error;
    if (recovery.command === undefined) throw new Error("Expected a suggested command");

    const found = await podyard.run(recovery.argv.slice(1), NO_VARIABLES);

    expect(recovery.command).toBe("podyard show get --profile staging 'Low Tide'");
    expect(found.envelope).toMatchObject({ ok: true, data: { title: "Low Tide" } });
  });
});
