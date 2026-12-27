import { readFile } from "node:fs/promises";

import { describe, expect, test } from "vitest";

import {
  answered,
  browserCli,
  codesSent,
  linkIn,
  redirectUriIn,
  SIGNED_IN,
  started,
  visit,
} from "./tests/browser.ts";
import { filesIn, tempDir } from "./tests/files.ts";
import {
  AUTHORIZATION_CODE,
  deviceClient,
  FINISH,
  LOGIN,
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
});
