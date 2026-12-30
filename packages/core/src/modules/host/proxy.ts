import { Buffer } from "node:buffer";
import http from "node:http";
import { unescape as decoded } from "node:querystring";

import type { Secrets } from "../secrets/secrets.ts";

const PROXIES = ["HTTP_PROXY", "HTTPS_PROXY"] as const;
const PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);

const EVERY_HOST = "*";
const NEVER_ASKED = "http://127.0.0.1";
const DIRECT = { HTTP_PROXY: NEVER_ASKED, HTTPS_PROXY: NEVER_ASKED, NO_PROXY: EVERY_HOST };
const BETWEEN_HOSTS = /[\s,]+/v;

const LOOPBACK_FOR_EVERY_CLIENT = ["localhost", ".localhost", "127.0.0.1"];
const LOOPBACK_FOR_HTTP = ["127.0.0.0-127.255.255.255", "::1"];
const LOOPBACK_FOR_FETCH = ["[::1]"];
const LOOPBACK = [...LOOPBACK_FOR_EVERY_CLIENT, ...LOOPBACK_FOR_HTTP, ...LOOPBACK_FOR_FETCH];

const SCHEME = /^\s*[a-z][a-z\d+.\-]*:\/\//iv;

type Env = NodeJS.ProcessEnv;

type Given = { readonly variable: string; readonly value: string };

function filledWinnerFirst(env: Env, name: string): readonly Given[] {
  return [name.toLowerCase(), name].flatMap((variable) => {
    const value = env[variable] ?? "";
    return value.trim() === "" ? [] : [{ variable, value }];
  });
}

type Credentials = Pick<URL, "username" | "password">;

function credentialsAsWritten(value: string): Credentials {
  const [, userInfo = ""] = /^(.*)@/sv.exec(value.replace(SCHEME, "")) ?? [];
  const [username = "", ...password] = userInfo.split(":");
  return { username, password: password.join(":") };
}

function noteCredentials(value: string, note: Secrets["noteForInspect"]): void {
  for (const credentials of [credentialsAsWritten(value), URL.parse(value)]) {
    if (credentials === null) continue;
    const { username, password } = credentials;
    if (username === "" && password === "") continue;
    const secret = password === "" ? username : password;
    note(secret);
    note(decoded(secret));
    note(Buffer.from(`${decoded(username)}:${decoded(password)}`).toString("base64"));
  }
}

function canBeDecoded(text: string): boolean {
  try {
    decodeURIComponent(text);
    return true;
  } catch {
    return false;
  }
}

function addressIn(value: string): string | null {
  const address = URL.parse(value);
  if (address === null || !PROTOCOLS.has(address.protocol)) return null;
  return [address.username, address.password].every(canBeDecoded) ? address.href : null;
}

function withoutBlankOnes(env: Env, install: () => void): void {
  const blank = PROXIES.flatMap((name) => [name.toLowerCase(), name])
    .map((variable) => [variable, env[variable]] as const)
    .filter(([, value]) => value !== undefined && value.trim() === "");
  for (const [variable] of blank) env[variable] = "";
  try {
    install();
  } finally {
    for (const [variable, value] of blank) env[variable] = value;
  }
}

/** Sends the later requests of this process through the proxies that `env`, its environment, names, except those to a loopback address, and gives `note` their credentials. Uses none when an address cannot be used, and returns the name of its variable, or the names joined by "or" when only Node knows which one. */
export function useProxy(env: Env, note: Secrets["noteForInspect"]): string | null {
  for (const { value } of PROXIES.flatMap((name) => filledWinnerFirst(env, name)))
    noteCredentials(value, note);
  const spared = (filledWinnerFirst(env, "NO_PROXY")[0]?.value ?? "")
    .split(BETWEEN_HOSTS)
    .filter(Boolean);
  if (spared.includes(EVERY_HOST)) {
    http.setGlobalProxyFromEnv(DIRECT);
    return null;
  }
  const proxies: { HTTP_PROXY?: string; HTTPS_PROXY?: string } = {};
  const variables: string[] = [];
  for (const name of PROXIES) {
    const [proxy] = filledWinnerFirst(env, name);
    if (proxy === undefined) continue;
    const address = addressIn(proxy.value);
    if (address === null) {
      note(proxy.value);
      return proxy.variable;
    }
    variables.push(proxy.variable);
    proxies[name] = address;
  }
  const NO_PROXY = [...spared, ...LOOPBACK].join(",");
  try {
    withoutBlankOnes(env, () => http.setGlobalProxyFromEnv({ ...proxies, NO_PROXY }));
  } catch {
    return variables.join(" or ");
  }
  return null;
}
