import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";

import { onTestFinished } from "vitest";
import { z } from "zod";

import type { AuthOptions, Cli, SettingsOf } from "../../../index.ts";
import type { RunResult, TestClient } from "../../../testing.ts";
import {
  clientAt,
  deviceClient,
  FINISH,
  LOGIN,
  type Provider,
  type Script,
  startProvider,
} from "./provider.ts";
import { ANA, cliWith } from "./service.ts";

const settings = { url: z.url() };

type Options = AuthOptions<"browser" | "device" | "token">;

type Methods = NonNullable<Cli["auth"]>["methods"];

function browserOptions(url: string): Options {
  return { issuer: url, ...clientAt(url) };
}

export function browserCli(
  optionsOf: (url: string) => Options | AuthOptions<"browser"> = browserOptions,
  methods: Methods = ["browser", "device", "token"],
): Cli {
  return cliWith({
    auth: {
      server: "url",
      methods,
      load: async () => ({
        default: ({ url }: SettingsOf<typeof settings>) => optionsOf(url),
      }),
    },
  });
}

const startedSchema = z.object({ data: z.object({ link: z.string() }) });

export function linkIn({ envelope }: RunResult): string {
  return startedSchema.parse(envelope).data.link;
}

export function redirectUriIn(link: string): URL {
  return new URL(new URL(link).searchParams.get("redirect_uri") ?? "");
}

export function stateIn(link: string): string {
  return new URL(link).searchParams.get("state") ?? "";
}

export type Page = {
  readonly status: number;
  readonly text: string;
  readonly headers: Readonly<Record<string, string>>;
};

const LONGEST_ANSWER_MS = 2000;
const TRY_AGAIN_MS = 20;

/** Loads an address as a browser does that a person reloads until something answers. */
export async function visit(address: string | URL, init: RequestInit = {}): Promise<Page> {
  for (;;) {
    try {
      const response = await fetch(address, init);
      const text = await response.text();
      return { status: response.status, text, headers: Object.fromEntries(response.headers) };
    } catch {
      await new Promise((resolve) => {
        setTimeout(resolve, TRY_AGAIN_MS);
      });
    }
  }
}

/** Whether something answers at an address soon; one that never does, as behind a tunnel, counts as closed. */
export async function isOpen(address: string | URL): Promise<boolean> {
  try {
    await fetch(address, { signal: AbortSignal.timeout(LONGEST_ANSWER_MS) });
    return true;
  } catch {
    return false;
  }
}

/** Another program that takes the port of an address. */
export async function occupy({ port, hostname }: URL, answer: RequestListener): Promise<void> {
  const server = createServer(answer);
  server.listen(Number(port), hostname);
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  });
}

export const SIGNED_IN = { ok: true, data: { profile: "live", account: ANA } };

export const SIGN_IN_AGAIN = {
  strategy: "manual",
  command: "pod-yard self auth login --profile live",
  argv: ["pod-yard", "self", "auth", "login", "--profile", "live"],
};

export type Started = {
  readonly provider: Provider;
  readonly client: TestClient;
  readonly link: string;
};

/** A client that ran `login` with the browser first, and the link it got. */
export async function started(script: Script = {}, cli = browserCli()): Promise<Started> {
  const provider = await startProvider(script);
  const client = await deviceClient(provider, cli);
  return { provider, client, link: linkIn(await client.run(LOGIN)) };
}

export function codesSent({ received }: Provider): readonly string[] {
  return received.flatMap(({ form }) => (form["code"] === undefined ? [] : [form["code"]]));
}

/** Runs `finish` while the browser goes on to an address, and gives what both got. */
export async function answered(
  { client }: Started,
  address: string,
): Promise<readonly [RunResult, Page]> {
  return Promise.all([client.run(FINISH), visit(address)]);
}
