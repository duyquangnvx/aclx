import { mkdir } from "node:fs/promises";

import { beforeEach, describe, expect, test, vi } from "vitest";

import type { RunResult, TestClient } from "../../testing.ts";
import type { Interrupt } from "../host/host.ts";
import { browserCli } from "./tests/browser.ts";
import {
  deviceCli,
  deviceClient,
  FINISH,
  LOGIN,
  LOGOUT,
  signedInClient,
  startProvider,
  until,
} from "./tests/provider.ts";

vi.mock(import("node:fs/promises"), { spy: true });

const { mkdir: actualMkdir } =
  await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");

beforeEach(() => {
  vi.mocked(mkdir).mockReset();
});

const EXPIRED = { now: Date.UTC(2027, 0, 1) };

const STILL_WAITS = "The sign-in still waits for the user, so run the same command again";

type Stop = () => void;

const BEFORE_THE_FIRST_TRY = (stop: Stop): void => {
  stop();
};
const AFTER_THE_FIRST_TRY = (stop: Stop): void => {
  setImmediate(stop);
};

async function interruptedAtItsTurn(
  client: TestClient,
  argv: readonly string[],
  when: (stop: Stop) => void,
): Promise<RunResult> {
  let send: ((signal: Interrupt) => void) | undefined;
  vi.mocked(mkdir).mockImplementation(async (path, options) => {
    const made = await actualMkdir(path, options);
    if (String(path).endsWith("sign-in-turns")) when(() => send?.("SIGINT"));
    return made;
  });
  return client.run(argv, {
    interrupts: (deliver) => {
      send = deliver;
    },
  });
}

function interruptedWith(message: string): object {
  return {
    error: {
      code: "CANCELLED",
      outcome: "not_applied",
      message: `SIGINT interrupted the Run. ${message}`,
    },
  };
}

describe("a Run that is stopped before it tried to get its turn tells of no other call", () => {
  test.each([
    { method: "device", cli: deviceCli() },
    { method: "browser", cli: browserCli() },
  ])("finish with $method", async ({ cli }) => {
    const client = await deviceClient(await startProvider(), cli);
    await client.run(LOGIN);

    const { envelope } = await interruptedAtItsTurn(client, FINISH, BEFORE_THE_FIRST_TRY);

    expect(envelope).toMatchObject(interruptedWith(STILL_WAITS));
  });

  test("logout", async () => {
    const client = await deviceClient(await startProvider());

    const { envelope } = await interruptedAtItsTurn(client, LOGOUT, BEFORE_THE_FIRST_TRY);

    const message =
      "The call ended before it could read or change the sign-in of the Profile 'live'";
    expect(envelope).toMatchObject(interruptedWith(message));
  });
});

describe("a Run that is stopped while another call has the turn", () => {
  test.each([
    {
      argv: LOGOUT,
      message: "Another call still changes the sign-in of the Profile 'live'",
    },
    { argv: FINISH, message: STILL_WAITS },
  ])("$argv says '$message'", async ({ argv, message }) => {
    const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
    const provider = await startProvider({ renewal: async () => released });
    const client = await signedInClient(provider);
    await client.run(LOGIN);
    const renewing = client.run(["list"], EXPIRED);
    await until(() => provider.renewals() === 1);

    const { envelope } = await interruptedAtItsTurn(client, argv, AFTER_THE_FIRST_TRY);
    release(undefined);
    await renewing;

    expect(envelope).toMatchObject(interruptedWith(message));
  });
});
