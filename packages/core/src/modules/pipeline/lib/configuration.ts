import type { Cli } from "../../definition/define.ts";
import { type CatalogError, deriveStrategy } from "../../envelope/catalog.ts";
import { catalogError } from "../../envelope/envelope.ts";
import type { Host } from "../../host/host.ts";
import { type Choice, openProfiles, type ProfileProblem } from "../../settings/profiles.ts";
import type { SettingValues } from "../../settings/settings.ts";

export type Configured =
  | { readonly ok: true; readonly given: { readonly settings?: SettingValues } }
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

/** Reports what keeps a Run from its Profile or its Settings, before any code of the app has run. */
export function notConfigured(problem: ProfileProblem): CatalogError {
  const { code, message } = problem;
  const known = {
    message,
    outcome: "not_started",
    strategy: deriveStrategy(code, "not_started", undefined),
  } as const;
  if (problem.code === "AMBIGUOUS") {
    const { candidates } = problem;
    return catalogError({ ...known, code: problem.code, details: { candidates } });
  }
  return catalogError({ ...known, code: problem.code, details: null });
}

/** What the CLI's declaration adds to the Dependencies factory's view of the Host, or why this Run cannot have it. */
export async function configure(cli: Cli, host: Host, choice: Choice): Promise<Configured> {
  const { name, settings } = cli;
  if (settings === undefined) return { ok: true, given: {} };
  const resolved = await openProfiles({ name, settings }, host).settingsWith(choice);
  if (!resolved.ok) return { ok: false, error: notConfigured(resolved.problem) };
  const { read } = resolved.value;
  if (read.ok) return { ok: true, given: { settings: read.settings } };
  const problem = { code: "USER_ACTION_REQUIRED", message: read.message } as const;
  return { ok: false, error: notConfigured(problem) };
}
