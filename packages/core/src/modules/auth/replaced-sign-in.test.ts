import { readFile } from "node:fs/promises";

import { describe, expect, test } from "vitest";

import type { RunResult, TestClient } from "../../testing.ts";
import {
  answered,
  browserCli,
  codesSent,
  linkIn,
  redirectUriIn,
  SIGN_IN_AGAIN,
  SIGNED_IN,
  started,
  visit,
} from "./tests/browser.ts";
import { filesIn, tempDir } from "./tests/files.ts";
import {
  ACCESS_TOKEN,
  AUTHORIZATION_CODE,
  deviceClient,
  FINISH,
  LOGIN,
  LOGOUT,
  type Provider,
  startProvider,
  until,
} from "./tests/provider.ts";

const WITH_DEVICE = [...LOGIN, "--method", "device"];

const SLOW_DEVICE = {
  status: 200,
  afterMs: 500,
  body: {
    device_code: "device-Second",
    user_code: "WDJB-MJHT",
    verification_uri: "https://pods.example/device",
    expires_in: 600,
    interval: 0,
  },
};

function asksForDeviceCode({ received }: Provider): boolean {
  return received.some(({ path }) => path === "/device_authorization");
}

describe("login while finish is under way", () => {
  test("leaves no code of the replaced sign-in, and finish goes on with the new one", async () => {
    const config = await tempDir();
    const provider = await startProvider({
      device: SLOW_DEVICE,
      token: (asked) => (asked === 1 ? "drop" : undefined),
    });
    const client = await deviceClient(provider, browserCli(), {
      env: { POD_YARD_CONFIG_DIR: config },
    });
    const link = linkIn(await client.run(LOGIN));
    await answered({ provider, client, link }, provider.allow(link));

    const replacing = client.run(WITH_DEVICE);
    await until(() => asksForDeviceCode(provider));
    const finishing = client.run(FINISH);
    await replacing;
    provider.approve();
    const finished = await finishing;

    const contents = await Promise.all(
      (await filesIn(config)).map(async (file) => readFile(file, "utf8")),
    );
    expect(finished.envelope).toMatchObject(SIGNED_IN);
    expect(contents.filter((content) => content.includes(AUTHORIZATION_CODE))).toEqual([]);
  });

  test("shows the person who approved the replaced link that nobody waits for it", async () => {
    const begun = await started({ device: SLOW_DEVICE });
    const { provider, client, link } = begun;

    const finishing = client.run(FINISH);
    await visit(redirectUriIn(link));
    const replacing = client.run(WITH_DEVICE);
    await until(() => asksForDeviceCode(provider));
    const page = await visit(provider.allow(link));
    await replacing;
    provider.approve();

    expect(page.status).toBe(404);
    expect(page.text).toContain("Open the newest link");
    expect((await finishing).envelope).toMatchObject(SIGNED_IN);
    expect(codesSent(provider)).toEqual([]);
  });

  test("lets finish go on in the browser when that replaced a device code", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider, browserCli());
    await client.run(WITH_DEVICE);

    const finishing = client.run(FINISH);
    await until(() => provider.polls() > 0);
    const link = linkIn(await client.run([...LOGIN, "--method", "browser"]));
    await visit(provider.allow(link));

    expect((await finishing).envelope).toMatchObject(SIGNED_IN);
    expect(codesSent(provider)).toHaveLength(1);
  });
});

const WITH_TOKEN = [...LOGIN, "--profile", "live", "--token-file", "-"];
const GIVEN = { stdin: ACCESS_TOKEN };

const NOTHING_STARTED = {
  error: {
    code: "AUTH_REQUIRED",
    outcome: "not_applied",
    message: expect.stringContaining("No sign-in was started") as unknown,
    recovery: SIGN_IN_AGAIN,
  },
};

type Finishing = { readonly client: TestClient; readonly finishing: Promise<RunResult> };

async function finishingWith(
  provider: Provider,
  client: TestClient,
  method: string,
): Promise<Finishing> {
  const begun = await client.run([...LOGIN, "--method", method]);
  const finishing = client.run(FINISH);
  if (method === "device") await until(() => provider.polls() > 0);
  else await visit(redirectUriIn(linkIn(begun)));
  return { client, finishing };
}

describe.each(["browser", "device"])("finish that waits with the method %s", (method) => {
  test("succeeds with the token that a person gives meanwhile", async () => {
    const provider = await startProvider();
    const signedOut = await deviceClient(provider, browserCli());
    const { client, finishing } = await finishingWith(provider, signedOut, method);

    const given = await client.run(WITH_TOKEN, GIVEN);

    expect(given.envelope).toMatchObject(SIGNED_IN);
    expect((await finishing).envelope).toMatchObject(SIGNED_IN);
  });

  test("does not take a token for another server", async () => {
    const provider = await startProvider();
    const other = await startProvider();
    const signedOut = await deviceClient(provider, browserCli());
    const { client, finishing } = await finishingWith(provider, signedOut, method);

    await client.run(["self", "profile", "set", "live", "--url", other.url]);
    await client.run(WITH_TOKEN, GIVEN);

    expect((await finishing).envelope).toMatchObject(NOTHING_STARTED);
  });

  test("is AUTH_REQUIRED after a logout, which ends the older token too", async () => {
    const provider = await startProvider();
    const signedIn = await deviceClient(provider, browserCli());
    await signedIn.run(WITH_TOKEN, GIVEN);
    const { client, finishing } = await finishingWith(provider, signedIn, method);

    await client.run(LOGOUT);

    expect((await finishing).envelope).toMatchObject(NOTHING_STARTED);
  });
});

describe("finish whose Profile gets another server", () => {
  test("says so when login replaced its link meanwhile, and login gives the new link again", async () => {
    const provider = await startProvider();
    const other = await startProvider();
    const signedOut = await deviceClient(provider, browserCli());
    const { client, finishing } = await finishingWith(provider, signedOut, "browser");

    await client.run(["self", "profile", "set", "live", "--url", other.url]);
    const link = linkIn(await client.run(LOGIN));

    expect((await finishing).envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        outcome: "not_applied",
        message: expect.stringContaining(
          `The Profile 'live' was changed from ${provider.url} to ${other.url} while this command waited`,
        ) as unknown,
        recovery: SIGN_IN_AGAIN,
      },
    });
    expect(linkIn(await client.run(LOGIN))).toBe(link);
    expect(other.received.filter(({ path }) => path === "/token")).toEqual([]);
  });

  test("says that the sign-in is for the older one when it starts after that", async () => {
    const provider = await startProvider();
    const other = await startProvider();
    const client = await deviceClient(provider, browserCli());
    await client.run(LOGIN);
    await client.run(["self", "profile", "set", "live", "--url", other.url]);

    expect((await client.run(FINISH)).envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: expect.stringContaining(
          `The sign-in was started for ${provider.url}, and the Profile 'live' is for ${other.url} since then`,
        ) as unknown,
        recovery: SIGN_IN_AGAIN,
      },
    });
  });
});

test("finish that starts when nothing waits is AUTH_REQUIRED, whatever token the Profile has", async () => {
  const provider = await startProvider();
  const client = await deviceClient(provider, browserCli());
  await client.run(WITH_TOKEN, GIVEN);

  expect((await client.run(FINISH)).envelope).toMatchObject(NOTHING_STARTED);
});
