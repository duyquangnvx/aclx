import { describe, expect, test } from "vitest";

import { ANA, META, start } from "./start.ts";

const TITLED_WITH_DOTS = {
  id: "show_dots",
  title: "..",
  description: "Morse code",
  followerCount: 3,
  createdAt: "2026-03-01T08:00:00.000Z",
};

describe.each([
  { command: "episode download", field: "episode", place: "argument <episode>", input: {} },
  { command: "episode get", field: "episode", place: "argument <episode>", input: {} },
  { command: "episode delete", field: "episode", place: "argument <episode>", input: {} },
  { command: "episode transcript", field: "episode", place: "argument <episode>", input: {} },
  { command: "episode update", field: "episode", place: "argument <episode>", input: {} },
  {
    command: "episode update",
    field: "show",
    place: "--show",
    input: { episode: "episode_ferry" },
  },
  {
    command: "show announce",
    field: "show",
    place: "argument <show>",
    input: { message: "Hello" },
  },
  { command: "episode list", field: "show", place: "--show", input: {} },
])("the ID that $command takes as $field", ({ command, field, place, input }) => {
  test.each([".", "..", "\ud800", "episode_\udc00"])(
    "is refused before the Dependencies are built when a request cannot carry it: %j",
    async (id) => {
      const { podyard } = await start();

      const { envelope, exitCode } = await podyard.run([...command.split(" "), "--input", "-"], {
        env: {},
        stdin: JSON.stringify({ ...input, [field]: id }),
      });

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "INVALID_INPUT",
          message: `Invalid input for ${command}`,
          outcome: "not_started",
          recovery: { strategy: "correct_input" },
          issues: [
            {
              path: [field],
              kind: "invalid",
              message: `${place}: Expected an ID that the Podcast service gave, such as one from a list`,
            },
          ],
        },
        meta: META,
      });
      expect(exitCode).toBe(2);
    },
  );
});

describe("show get, which takes a title too", () => {
  test("finds a Show whose title could not be an ID", async () => {
    const { podyard } = await start({ accounts: [{ ...ANA, shows: [TITLED_WITH_DOTS] }] });

    const { envelope } = await podyard.run("show get", { show: ".." });

    expect(envelope).toEqual({ ok: true, data: TITLED_WITH_DOTS, meta: META });
  });

  test("refuses half of a surrogate pair, which a request cannot carry", async () => {
    const { podyard } = await start();

    const { envelope, exitCode } = await podyard.run(["show", "get", "--input", "-"], {
      env: {},
      stdin: JSON.stringify({ show: "Tide \ud800" }),
    });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid input for show get",
        outcome: "not_started",
        recovery: { strategy: "correct_input" },
        issues: [
          {
            path: ["show"],
            kind: "invalid",
            message: "argument <show>: Expected text without half of a surrogate pair",
          },
        ],
      },
      meta: META,
    });
    expect(exitCode).toBe(2);
  });
});
