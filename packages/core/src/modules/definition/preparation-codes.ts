import type { ErrorCode } from "../envelope/catalog.ts";
import type { ProfileUse } from "./framework-command.ts";

/** With what the framework fails a Run for the proxy of the environment. */
export const PROXY_CODES = ["USER_ACTION_REQUIRED"] as const;

/** With what the framework fails a Run for the choice of its Profile or for a Setting. */
export const CONFIGURATION_CODES = ["USER_ACTION_REQUIRED", "AMBIGUOUS", "NOT_FOUND"] as const;

/** With what the framework fails a Run of a command under `self` for the Profile, by what that command does with it. */
export const PROFILE_USE_CODES: Readonly<Record<ProfileUse, readonly ErrorCode[]>> = {
  argument: [],
  stored: CONFIGURATION_CODES,
  shown: [],
  unused: ["USER_ACTION_REQUIRED", "NOT_FOUND"],
};

/** With what the framework fails a Run for its sign-in. */
export const SIGN_IN_CODES = ["AUTH_REQUIRED"] as const;

/** With what else it fails a Run when a sign-in can expire, and has to be renewed. */
export const RENEWAL_CODES = ["UNAVAILABLE"] as const;
