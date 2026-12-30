import { type GiveToken, tokenInUse } from "../../definition/auth.ts";
import type { Cli } from "../../definition/define.ts";
import type { ProfileUse } from "../../definition/framework-command.ts";
import type { CatalogError } from "../../envelope/catalog.ts";
import { needsPerson, type Unusable } from "../../envelope/attempt.ts";
import type { Obstacle } from "../../envelope/obstacle.ts";
import type { Host } from "../../host/host.ts";
import { type Choice, chosenProfile, openProfiles } from "../../profiles/profiles.ts";
import type { SettingValues } from "../../settings/settings.ts";
import { obstructed, type Running } from "./settled.ts";

type Given = { readonly settings?: SettingValues; readonly token?: GiveToken };

export type Configured =
  | { readonly ok: true; readonly given: Given }
  | { readonly ok: false; readonly error: CatalogError };

const NO_PROFILE: Choice = { kind: "none" };

/** Why a Run that may send a request cannot go on when the address of the proxy in this variable cannot be used. */
export function unusableProxy(variable: string): Unusable {
  return needsPerson(
    `The address of the proxy in ${variable} cannot be used. Ask the user to correct it (expected: such as http://proxy.example.com:8080), or to unset the variable`,
  );
}

/** Decides the Profile of a Run whose `--profile` is `named`; a CLI without Settings has none. A command of the framework that uses no Profile gets none, and only a name that the caller gave is looked up for it. */
export async function chooseProfile(
  cli: Cli,
  host: Host,
  use: ProfileUse | null,
  named: string | undefined,
): Promise<Choice> {
  const { name, settings } = cli;
  if (settings === undefined) return NO_PROFILE;
  const profiles = openProfiles({ name, settings }, host);
  if (use === "unused") {
    const choice = named === undefined ? NO_PROFILE : await profiles.choose(named, null);
    return choice.kind === "undecided" ? choice : NO_PROFILE;
  }
  return profiles.choose(named, use === "stored" ? null : tokenInUse(cli, host.env));
}

/** What the CLI's declaration adds to the Dependencies factory's view of the Host, or why this Run cannot have it. */
export async function configure(running: Running, host: Host, choice: Choice): Promise<Configured> {
  const { cli, command, secrets, cancellation } = running;
  const { signal, outlast } = cancellation;
  const { name, settings: shape, auth } = cli;
  const without = (obstacle: Obstacle): Configured => ({
    ok: false,
    error: obstructed(running, "prepare", obstacle),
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
  const { openSignIns } = await import("../../auth/sign-ins.ts");
  const signIns = openSignIns({ name, settings: shape, auth }, host);
  const profile = chosenProfile(choice);
  const { check, token } = signIns.forRun({ profile, sourced, secrets, signal, outlast });
  const obstacle = command.auth === false ? null : await cancellation.wait(check);
  return obstacle === null ? { ok: true, given: { settings, token } } : without(obstacle);
}
