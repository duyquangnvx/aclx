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
      const { HTTP_PROXY: proxy = "none" } = process.env;
      const { password } = new URL(proxy);
      throw new Error(`no reply through ${proxy}, with ${decodeURIComponent(password)}`, { cause });
    }
  },
});
