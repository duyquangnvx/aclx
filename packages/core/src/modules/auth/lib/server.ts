import { type Attempt, failed, needsPerson } from "../../envelope/attempt.ts";
import type { SourcedSetting, Written } from "../../settings/settings.ts";
import { unencrypted } from "./tokens.ts";

/** The Setting that decides the server, out of those of a Run. */
export function serverIn(sourced: readonly SourcedSetting[], key: string): SourcedSetting {
  const server = sourced.find((setting) => setting.key === key);
  if (server === undefined) throw new TypeError(`Expected auth.server '${key}' to be a Setting`);
  return server;
}

function isOtherInVariable({ source, value, withoutVariable }: SourcedSetting): boolean {
  const { value: own } = withoutVariable;
  return source === "variable" && own !== null && own !== value;
}

/** The server that a person can sign the Profile in to, or why there is none; `profile` is null when the Run uses none. */
export function serverFor(profile: string | null, setting: SourcedSetting): Attempt<Written> {
  const { key, value, variable, withoutVariable } = setting;
  if (value === null) {
    const message = `A sign-in is for one server, and nothing gives '${key}'. Ask the user for it`;
    return failed(needsPerson(message));
  }
  if (profile !== null && isOtherInVariable(setting)) {
    const message = `${variable} is ${String(value)}, but the Profile '${profile}' is for ${String(withoutVariable.value)}. Ask the user to unset ${variable}, or to sign in to that server with a Profile of its own`;
    return failed(needsPerson(message));
  }
  const unsafe = unencrypted(value);
  return unsafe === null ? { ok: true, value } : failed(unsafe);
}
