import { tokenInUse } from "../../definition/auth.ts";
import type { Cli, LoadedCommand } from "../../definition/define.ts";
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
  cli: Cli,
  host: Host,
  command: LoadedCommand,
  named: string | undefined,
): Promise<Choice> {
  const { name, settings } = cli;
  if (settings === undefined) return { kind: "none" };
  const token = command.profile === "stored" ? null : tokenInUse(cli, host.env);
  return openProfiles({ name, settings }, host).choose(named, token);
}

/** What the CLI's declaration adds to the Dependencies factory's view of the Host, or why this Run cannot have it. */
export async function configure(running: Running, host: Host, choice: Choice): Promise<Configured> {
  const { cli, command, secrets, cancellation } = running;
  const { signal, outlast } = cancellation;
  const { name, settings: shape, auth } = cli;
  const without = (refusal: Refusal): Configured => ({
    ok: false,
    error: refused(running, "prepare", refusal),
  });
  if (shape === undefined) return { ok: true, given: {} };
  const profiles = openProfiles({ name, settings: shape }, host);
  const resolved = await cancellation.wait(async () => profiles.settingsWith(choice));
  if (!resolved.ok) return without(resolved.problem);
  const { sourced, read } = resolved.value;
  if (!read.ok) {
    return without({ code: "USER_ACTION_REQUIRED", message: read.message, details: null });
  }
  const { settings } = read;
  if (auth === undefined) return { ok: true, given: { settings } };
  const { signIn } = await import("../../auth/sign-in.ts");
  const profile = choice.kind === "chosen" ? choice.name : null;
  const { check, token } = signIn({
    cli: { name, auth },
    host,
    profile,
    sourced,
    secrets,
    signal,
    outlast,
  });
  const refusal = command.auth === false ? null : await cancellation.wait(check);
  return refusal === null ? { ok: true, given: { settings, token } } : without(refusal);
}
