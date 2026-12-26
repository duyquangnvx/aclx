import type { Cli } from "../../definition/define.ts";
import type { CatalogError } from "../../envelope/catalog.ts";
import type { Refusal } from "../../envelope/refusal.ts";
import type { Host } from "../../host/host.ts";
import { type Choice, openProfiles } from "../../settings/profiles.ts";
import type { SettingValues } from "../../settings/settings.ts";
import { refused, type Running } from "./settled.ts";

type Given = { readonly settings?: SettingValues; readonly token?: () => Promise<string> };

export type Configured =
  | { readonly ok: true; readonly given: Given }
  | { readonly ok: false; readonly error: CatalogError };

/** Decides the Profile of a Run whose `--profile` is `named`; a CLI without Settings has none. */
export async function chooseProfile(
  { name, settings }: Cli,
  host: Host,
  named: string | undefined,
): Promise<Choice> {
  if (settings === undefined) return { kind: "none" };
  return openProfiles({ name, settings }, host).choose(named);
}

/** What the CLI's declaration adds to the Dependencies factory's view of the Host, or why this Run cannot have it. */
export async function configure(running: Running, host: Host, choice: Choice): Promise<Configured> {
  const { cli, command, secrets, cancellation } = running;
  const { name, settings: shape, auth } = cli;
  const without = (refusal: Refusal): Configured => ({
    ok: false,
    error: refused(running, "prepare", refusal),
  });
  if (shape === undefined) return { ok: true, given: {} };
  const profiles = openProfiles({ name, settings: shape }, host);
  const resolved = await cancellation.wait(async () => profiles.settingsWith(choice));
  if (!resolved.ok) return without(resolved.problem);
  const { read } = resolved.value;
  if (!read.ok) {
    return without({ code: "USER_ACTION_REQUIRED", message: read.message, details: null });
  }
  const { settings } = read;
  if (auth === undefined) return { ok: true, given: { settings } };
  const { signIn } = await import("../../auth/sign-in.ts");
  const { refusal, token } = signIn(name, host.env, secrets);
  if (refusal !== null && command.auth !== false) return without(refusal);
  return { ok: true, given: { settings, token } };
}
