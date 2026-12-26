import type { CatalogError } from "../../envelope/catalog.ts";
import type { Refusal } from "../../envelope/refusal.ts";
import type { Host } from "../../host/host.ts";
import { readSettings, type SettingValues } from "../../settings/settings.ts";
import { refused, type Running } from "./settled.ts";

type Given = { readonly settings?: SettingValues; readonly token?: () => Promise<string> };

export type Configured =
  | { readonly ok: true; readonly given: Given }
  | { readonly ok: false; readonly error: CatalogError };

/** What the CLI's declaration adds to the Dependencies factory's view of the Host, or why this Run cannot have it. */
export async function configure(running: Running, env: Host["env"]): Promise<Configured> {
  const { cli, command, secrets } = running;
  const without = (refusal: Refusal): Configured => ({
    ok: false,
    error: refused(running, "prepare", refusal),
  });
  if (cli.settings === undefined) return { ok: true, given: {} };
  const read = readSettings(cli.settings, cli.name, env);
  if (!read.ok) {
    return without({ code: "USER_ACTION_REQUIRED", message: read.message, details: null });
  }
  const { settings } = read;
  if (cli.auth === undefined) return { ok: true, given: { settings } };
  const { signIn } = await import("../../auth/sign-in.ts");
  const { refusal, token } = signIn(cli.name, env, secrets);
  if (refusal !== null && command.auth !== false) return without(refusal);
  return { ok: true, given: { settings, token } };
}
