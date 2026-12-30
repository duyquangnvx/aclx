import { type Attempt, failed, needsPerson, type Unusable } from "../envelope/attempt.ts";
import type { SourcedSetting, Written } from "../settings/settings.ts";
import { unencrypted } from "./tokens.ts";

/** The Setting that decides the server, out of those of a Run. */
export function serverIn(sourced: readonly SourcedSetting[], key: string): SourcedSetting {
  const server = sourced.find((setting) => setting.key === key);
  if (server === undefined) throw new TypeError(`Expected auth.server '${key}' to be a Setting`);
  return server;
}

export function isOtherInVariable({ source, value, withoutVariable }: SourcedSetting): boolean {
  const { value: own } = withoutVariable;
  return source === "variable" && own !== null && own !== value;
}

/** Why a sign-in stops when the variable of its server names another one than the Profile. */
export function otherServerInVariable({ variable, value }: SourcedSetting, but: string): Unusable {
  return needsPerson(
    `${variable} is ${String(value)}, but ${but}. Ask the user to unset ${variable}, or to sign in to that server with a Profile of its own`,
  );
}

/** The server that a person can sign the Profile in to, or why there is none; `profile` is null when the Run uses none. */
export function serverFor(profile: string | null, setting: SourcedSetting): Attempt<Written> {
  const { key, value, withoutVariable } = setting;
  if (value === null) {
    const message = `A sign-in is for one server, and nothing gives '${key}'. Ask the user for it`;
    return failed(needsPerson(message));
  }
  if (profile !== null && isOtherInVariable(setting)) {
    const but = `the Profile '${profile}' is for ${String(withoutVariable.value)}`;
    return failed(otherServerInVariable(setting, but));
  }
  const unsafe = unencrypted(value);
  return unsafe === null ? { ok: true, value } : failed(unsafe);
}
