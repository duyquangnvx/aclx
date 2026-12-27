import { writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";

import type { TestClient } from "../../testing.ts";
import { tempDir } from "./tests/files.ts";
import { deviceCli, LOGIN, startProvider } from "./tests/provider.ts";
import { clientOf, login, setProfile } from "./tests/service.ts";

const PROFILES = ["self", "profile", "list"];

type Without = {
  readonly client: TestClient;
  readonly config: string;
  readonly env: Readonly<Record<string, string>>;
};

async function withoutProfile(url: string): Promise<Without> {
  const config = await tempDir();
  const env = { POD_YARD_CONFIG_DIR: config, POD_YARD_URL: url };
  return { client: clientOf(deviceCli(), { env }), config, env };
}

test("a sign-in that the server does not start leaves no Profile behind", async () => {
  const provider = await startProvider({ device: { status: 503, body: {} } });
  const { client } = await withoutProfile(provider.url);

  const { envelope } = await client.run(LOGIN);
  const profiles = await client.run(PROFILES);

  expect(envelope).toMatchObject({ error: { code: "UNAVAILABLE", outcome: "not_applied" } });
  expect(profiles.envelope).toMatchObject({ data: [] });
});

test("a link that cannot be stored after the server was is partial", async () => {
  let config = "";
  const provider = await startProvider({
    metadata: (url) => {
      writeFileSync(join(config, "waiting-sign-ins"), "in the way of the directory");
      const body = {
        issuer: url,
        token_endpoint: `${url}/token`,
        device_authorization_endpoint: `${url}/device_authorization`,
      };
      return { status: 200, body };
    },
  });
  const without = await withoutProfile(provider.url);
  ({ config } = without);

  const { envelope } = await without.client.run(LOGIN);
  const profiles = await without.client.run(PROFILES);

  expect(envelope).toMatchObject({ error: { code: "USER_ACTION_REQUIRED", outcome: "partial" } });
  expect(profiles.envelope).toMatchObject({
    data: [{ profile: "default", settings: { url: provider.url }, signIn: null }],
  });
});

test.each([
  { state: "was stored with it", named: false, outcome: "partial" },
  { state: "was in the Profile", named: true, outcome: "not_applied" },
])("a token that cannot be stored is $outcome when the server $state", async (row) => {
  const { url } = await startProvider();
  const { client, config, env } = await withoutProfile(url);
  if (row.named) await setProfile(client, "default", url);
  const inTheWay = join(config, "sign-ins");
  await writeFile(inTheWay, "in the way of the directory");

  const { envelope } = await login(client, [], { env });

  expect(envelope).toMatchObject({
    error: {
      code: "USER_ACTION_REQUIRED",
      outcome: row.outcome,
      message: expect.stringContaining(inTheWay) as unknown,
    },
  });
});
