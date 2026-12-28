import { Buffer } from "node:buffer";
import http from "node:http";

import type { Secrets } from "../binding/secrets.ts";
import type { Host } from "./host.ts";

const PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);
const EVERY_HOST = "*";
const BETWEEN_HOSTS = /[\s,]+/v;

const LOOPBACK_FOR_EVERY_CLIENT = ["localhost", ".localhost", "127.0.0.1"];
const LOOPBACK_FOR_HTTP = ["127.0.0.0-127.255.255.255", "::1"];
const LOOPBACK_FOR_FETCH = ["[::1]"];
const LOOPBACK = [...LOOPBACK_FOR_EVERY_CLIENT, ...LOOPBACK_FOR_HTTP, ...LOOPBACK_FOR_FETCH];

type Env = Host["env"];

type Given = { readonly variable: string; readonly value: string };

function firstFilled(env: Env, name: string): Given | null {
  for (const variable of [name.toLowerCase(), name]) {
    const value = env[variable];
    if (value !== undefined && value !== "") return { variable, value };
  }
  return null;
}

function isTakenByNode(address: string): boolean {
  try {
    http.setGlobalProxyFromEnv({ HTTP_PROXY: address })();
    return true;
  } catch {
    return false;
  }
}

function addressIn(value: string): URL | null {
  const address = URL.parse(value);
  if (address === null || !PROTOCOLS.has(address.protocol)) return null;
  return isTakenByNode(address.href) ? address : null;
}

function noteCredentials({ username, password }: URL, note: Secrets["note"]): void {
  const [name, word] = [decodeURIComponent(username), decodeURIComponent(password)];
  note(password === "" ? username : password);
  note(word === "" ? name : word);
  note(Buffer.from(`${name}:${word}`).toString("base64"));
}

function hostsWithoutProxy(env: Env): string {
  const hosts = (firstFilled(env, "NO_PROXY")?.value ?? "").split(BETWEEN_HOSTS).filter(Boolean);
  return hosts.includes(EVERY_HOST) ? EVERY_HOST : [...hosts, ...LOOPBACK].join(",");
}

/** Sends the later requests of this process through the proxies that `env` names, except those to a loopback address. Gives the name of a variable whose address cannot be used, and then uses none. */
export function useProxy(env: Env, note: Secrets["note"]): string | null {
  const proxies: { HTTP_PROXY?: string; HTTPS_PROXY?: string } = {};
  for (const name of ["HTTP_PROXY", "HTTPS_PROXY"] as const) {
    const proxy = firstFilled(env, name);
    if (proxy === null) continue;
    const address = addressIn(proxy.value);
    if (address === null) {
      note(proxy.value);
      return proxy.variable;
    }
    if (address.username !== "" || address.password !== "") noteCredentials(address, note);
    proxies[name] = address.href;
  }
  http.setGlobalProxyFromEnv({ ...proxies, NO_PROXY: hostsWithoutProxy(env) });
  return null;
}
