import { expect, test } from "vitest";
import { z } from "zod";

import { defineCli } from "../../index.ts";
import { testCli } from "../../testing.ts";

const Contract = z.object({
  data: z.object({
    output: z.object({ data: z.record(z.string(), z.unknown()) }),
    execution: z.object({ effect: z.string() }),
  }),
});

const BOTH = { current: "1.4.0", latest: "1.5.0" };
const INSTALL = ["npm install -g --prefix /opt/node @acme/shop@1.5.0"];

async function contract() {
  await using client = testCli(defineCli({ name: "shop", commands: {} }));
  const { stdout } = await client.run(["self", "update-check", "--schema"]);
  return Contract.parse(JSON.parse(stdout)).data;
}

test("self update-check is a read", async () => {
  expect((await contract()).execution.effect).toBe("read");
});

test.each([
  { allowed: true, state: { upToDate: true, commands: [], reason: null } },
  { allowed: true, state: { upToDate: false, commands: INSTALL, reason: null } },
  { allowed: true, state: { upToDate: false, commands: [], reason: "Not a copy of npm" } },
  { allowed: false, state: { upToDate: true, commands: INSTALL, reason: null } },
  { allowed: false, state: { upToDate: true, commands: [], reason: "Not a copy of npm" } },
  { allowed: false, state: { upToDate: false, commands: [], reason: null } },
  { allowed: false, state: { upToDate: false, commands: INSTALL, reason: "Not a copy of npm" } },
])("the contract allows $state: $allowed", async ({ allowed, state }) => {
  const { output } = await contract();

  expect(z.fromJSONSchema(output.data).safeParse({ ...BOTH, ...state }).success).toBe(allowed);
});
