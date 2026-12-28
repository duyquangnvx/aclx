import { once } from "node:events";
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { buildFixture } from "./tests/build-fixture.ts";
import { listen } from "../../tests/loopback.ts";
import { ROOM_FOR_A_LOADED_MACHINE, startFixture } from "./tests/start-fixture.ts";

const DEADLINE_EXCEEDED = 4;

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

describe("a process whose own token never comes", ROOM_FOR_A_LOADED_MACHINE, () => {
  test.each([
    { hangs: "first", follows: "ignores", options: [], outcome: "unknown", sent: ["/vault"] },
    { hangs: "newer", follows: "ignores", options: [], outcome: "unknown", sent: ["/", "/vault"] },
    {
      hangs: "first",
      follows: "follows",
      options: ["--until-stopped"],
      outcome: "not_applied",
      sent: ["/vault"],
    },
    {
      hangs: "newer",
      follows: "follows",
      options: ["--until-stopped"],
      outcome: "not_applied",
      sent: ["/", "/vault"],
    },
  ])(
    "ends after its Deadline with $outcome when the wait for the $hangs one $follows signal",
    async ({ hangs, options, outcome, sent }) => {
      const asked: (string | undefined)[] = [];
      const server = createServer(({ url }, response) => {
        asked.push(url);
        if (url !== "/vault") response.writeHead(401).end();
      });
      const url = `http://${(await listen(server)).address}`;

      const child = startFixture(built, ["authorizes", url, hangs, "--timeout", "3s", ...options]);
      const [exit, stderr] = await Promise.all([once(child, "exit"), text(child.stderr)]);

      expect(JSON.parse(stderr)).toMatchObject({ error: { code: "DEADLINE_EXCEEDED", outcome } });
      expect(exit).toEqual([DEADLINE_EXCEEDED, null]);
      expect(asked).toEqual(sent);
    },
  );
});
