import { Buffer } from "node:buffer";
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import process from "node:process";
import { text } from "node:stream/consumers";

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

async function withHttp(url: string): Promise<string> {
  const { get } = url.startsWith("https:") ? https : http;
  const request = get(url);
  const [response] = z
    .tuple([z.instanceof(http.IncomingMessage)])
    .parse(await once(request, "response"));
  return text(response);
}

const CLIENTS = {
  fetch: async (url: string) => (await fetch(url)).text(),
  http: withHttp,
} satisfies Record<string, (url: string) => Promise<string>>;

function proxiesInEveryForm(): readonly string[] {
  const { http_proxy: lower = "", HTTP_PROXY: upper = "" } = process.env;
  return [lower, upper]
    .filter((value) => URL.canParse(value))
    .flatMap((value) => {
      const { href, username, password } = new URL(value);
      const credentials = [username, password].map((part) => decodeURIComponent(part));
      return [value, href, ...credentials, Buffer.from(credentials.join(":")).toString("base64")];
    });
}

export const input = {
  url: z.string(),
  with: z.enum(["fetch", "http"]).default("fetch"),
};

export default defineCommand({
  input,
  description: "Send one request, and throw an error that names the proxy when it fails",
  output: z.object({ reply: z.string() }),
  execution: { effect: "read" },
  cli: { positional: ["url"] },
  run: async ({ input: { url, with: client } }) => {
    try {
      return { reply: await CLIENTS[client](url) };
    } catch (cause) {
      throw new Error(`no reply through ${proxiesInEveryForm().join(" or ")}`, { cause });
    }
  },
});
