import { describe, expect, test } from "vitest";

import { freshDirectory, installed, latest, npm, SHOP, updateCheck } from "./tests/run-on.ts";

const LOWEST_FIRST = [
  "1.0.0-alpha",
  "1.0.0-alpha.1",
  "1.0.0-alpha.beta",
  "1.0.0-beta",
  "1.0.0-beta.2",
  "1.0.0-beta.11",
  "1.0.0-rc.1",
  "1.0.0",
  "1.9.0",
  "1.10.0",
  "2.0.0",
];

const PAIRS = LOWEST_FIRST.slice(1).map((higher, index) => ({
  lower: LOWEST_FIRST[index] ?? "",
  higher,
}));

async function answerFor(current: string, published: string) {
  const packageRoot = await installed(await freshDirectory(), { ...SHOP, version: current });
  return updateCheck({ npm: npm(latest(published)), packageRoot });
}

describe("the order of versions", () => {
  test.each(PAIRS)("$higher is newer than $lower", async ({ lower, higher }) => {
    const behind = await answerFor(lower, higher);
    const ahead = await answerFor(higher, lower);

    expect(behind.envelope).toMatchObject({
      data: { current: lower, latest: higher, upToDate: false },
    });
    expect(ahead.envelope).toMatchObject({
      ok: true,
      data: { current: higher, latest: lower, upToDate: true, commands: [], reason: null },
    });
  });

  test.each([
    ["1.4.0", "1.4.0"],
    ["1.4.0+build.7", "1.4.0"],
  ])("%s is up to date when the latest is %s", async (current, published) => {
    const { envelope, exitCode } = await answerFor(current, published);

    expect(envelope).toMatchObject({
      ok: true,
      data: { current, latest: published, upToDate: true, commands: [], reason: null },
    });
    expect(exitCode).toBe(0);
  });
});
