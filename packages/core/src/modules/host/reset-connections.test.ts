import { rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";

import { buildFixture } from "./tests/build-fixture.ts";
import { listen } from "../../tests/loopback.ts";
import { FINISH, waitingCli } from "./tests/sign-in-cli.ts";
import { startSignInServer } from "./tests/sign-in-server.ts";
import { ROOM_FOR_A_LOADED_MACHINE } from "./tests/start-fixture.ts";

const LOGIN = ["self", "auth", "login"];
const IN_THE_BROWSER = { FIXTURE_BROWSER: "is offered" };

const waitingSchema = z.object({ data: z.object({ link: z.string() }) });

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

async function startResetting(port?: number): Promise<string> {
  const server = createServer((socket: Socket) => socket.resetAndDestroy());
  return (await listen(server, { port })).address;
}

describe("a connection that is reset at once", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("tells finish that another program has the port of the browser's answer", async () => {
    const server = await startSignInServer(() => ({ afterMs: 0 }));
    const { run } = await waitingCli(built, server, undefined, IN_THE_BROWSER);
    const { data } = waitingSchema.parse((await run(LOGIN)).envelope);
    const back = new URL(new URL(data.link).searchParams.get("redirect_uri") ?? "");
    await startResetting(Number(back.port));

    const { envelope } = await run(FINISH);

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: expect.stringContaining("Another program has taken the port") as unknown,
      },
    });
  });

  test("tells login that the sign-in server could not be reached", async () => {
    const url = `http://${await startResetting()}`;
    const { run } = await waitingCli(built, { url }, undefined, IN_THE_BROWSER);

    const { envelope } = await run(LOGIN);

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: expect.stringMatching(
          new RegExp(`sign-in server at ${url} .*\\(E[A-Z]+[^)]*\\)$`, "u"),
        ) as unknown,
        details: { cause: "network" },
        recovery: { strategy: "retry" },
      },
    });
  });
});
