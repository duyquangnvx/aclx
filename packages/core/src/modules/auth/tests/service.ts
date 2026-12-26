import { once } from "node:events";
import { createServer } from "node:http";

import { onTestFinished } from "vitest";
import { z } from "zod";

import type { AuthOptions, Cli, HostView, SettingsOf } from "../../../index.ts";
import { testCli, type RunResult, type TestClient, type TestOptions } from "../../../testing.ts";
import type { LoadedCommand } from "../../definition/define.ts";

const LOOPBACK = "127.0.0.1";

export const TOKEN = "eyJhbGciOi.pod-yard_7";
export const OTHER_TOKEN = "eyJhbGciOi.pod-yard_8";

export const ANA = { id: "account_1", name: "Ana" };
export const BEN = { id: "account_2", name: "Ben" };

const ACCOUNTS: Readonly<Record<string, typeof ANA>> = {
  [`Bearer ${TOKEN}`]: ANA,
  [`Bearer ${OTHER_TOKEN}`]: BEN,
};

type Received = { readonly path: string; readonly authorization: string | null };

/** A service on a loopback port, with every request that reached it. It knows the accounts of both tokens. */
export type Service = { readonly url: string; readonly received: readonly Received[] };

export async function startService(status = 200): Promise<Service> {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    const { url: path = "/", headers } = request;
    received.push({ path, authorization: headers.authorization ?? null });
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(ACCOUNTS[headers.authorization ?? ""] ?? null));
  });
  server.listen(0, LOOPBACK);
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a TCP port");
  return { url: `http://${LOOPBACK}:${String(address.port)}`, received };
}

const settings = {
  url: z.url().describe("The service's URL"),
  team: z.string().optional(),
};

type View = HostView<typeof settings> & { readonly token: () => Promise<string> };

export const clientSchema = z.object({
  get: z.custom<(path: string) => Promise<number>>((value) => typeof value === "function"),
});

/** A read that sends the token of the sign-in to the service. */
export const list: LoadedCommand = {
  description: "List",
  output: z.object({ status: z.number() }),
  execution: { effect: "read" },
  errors: [],
  run: async ({ deps }) => ({ status: await clientSchema.parse(deps).get("/shows") }),
};

const accountSchema = z.object({ id: z.string(), name: z.string() });

export type Account = z.output<typeof accountSchema>;

async function whoIs(url: string, token: string): Promise<Account> {
  const response = await fetch(`${url}/account`, { headers: { authorization: `Bearer ${token}` } });
  return accountSchema.parse(await response.json());
}

type Auth = NonNullable<Cli["auth"]>;

export function authWith(options: AuthOptions<"token">): Auth {
  return { server: "url", methods: ["token"], load: async () => ({ default: () => options }) };
}

const auth: Auth = {
  ...authWith({}),
  load: async () => ({
    default: ({ url }: SettingsOf<typeof settings>): AuthOptions<"token"> => ({
      identify: async (token) => whoIs(url, token),
    }),
  }),
};

export function cliWith(rest: Partial<Cli> = {}): Cli {
  return {
    name: "pod-yard",
    settings,
    auth,
    commands: { list: async () => ({ input: list.input, default: list }) },
    deps: {
      load: async () => ({
        default: ({ settings: { url }, token }: View) => ({
          get: async (path: string) => {
            const headers = { authorization: `Bearer ${await token()}` };
            return (await fetch(`${url}${path}`, { headers })).status;
          },
        }),
      }),
    },
    ...rest,
  };
}

export function clientOf(cli: Cli = cliWith(), options: TestOptions = {}): TestClient {
  const client = testCli(cli, options);
  onTestFinished(() => client[Symbol.asyncDispose]());
  return client;
}

/** Signs in with a token on stdin, to the Profile that `argv` names, if any. */
export async function login(
  client: TestClient,
  argv: readonly string[] = [],
  { token = TOKEN, env = {} }: { token?: string; env?: Readonly<Record<string, string>> } = {},
): Promise<RunResult> {
  return client.run(["self", "auth", "login", "--token-file", "-", ...argv], {
    stdin: `${token}\n`,
    env,
  });
}

export async function setProfile(client: TestClient, name: string, url: string): Promise<void> {
  const { stderr } = await client.run(["self", "profile", "set", name, "--url", url]);
  if (stderr !== "") throw new Error(`Expected the Profile to be stored, got ${stderr}`);
}
