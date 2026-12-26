import type { Cli } from "../../definition/define.ts";
import { type CatalogError, deriveStrategy } from "../../envelope/catalog.ts";
import { catalogError } from "../../envelope/envelope.ts";
import type { Host } from "../../host/host.ts";
import { readSettings, type SettingValues } from "../../settings/settings.ts";

export type Configured =
  | { readonly ok: true; readonly given: { readonly settings?: SettingValues } }
  | { readonly ok: false; readonly error: CatalogError };

/** What the CLI's declaration adds to the Dependencies factory's view of the Host, or why this Run cannot have it. */
export function configure(cli: Cli, env: Host["env"]): Configured {
  if (cli.settings === undefined) return { ok: true, given: {} };
  const read = readSettings(cli.settings, cli.name, env);
  if (read.ok) return { ok: true, given: { settings: read.settings } };
  const error = catalogError({
    code: "USER_ACTION_REQUIRED",
    message: read.message,
    outcome: "not_started",
    strategy: deriveStrategy("USER_ACTION_REQUIRED", "not_started", undefined),
    details: null,
  });
  return { ok: false, error };
}
