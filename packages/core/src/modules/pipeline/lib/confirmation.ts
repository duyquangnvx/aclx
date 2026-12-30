import { confirmationRule, type LoadedCommand } from "../../definition/define.ts";
import { type CatalogError, catalogError } from "../../envelope/catalog.ts";

export function needsConfirmation(
  command: LoadedCommand,
  input: Readonly<Record<string, unknown>>,
): boolean {
  const rule = confirmationRule(command.execution);
  return typeof rule === "function" ? rule(input) : rule === "always";
}

/** Asks for the Confirmation of a command, naming the Profile it would run with. */
export function confirmationRequired(
  path: string,
  command: LoadedCommand,
  profile: string | null,
): CatalogError {
  const account = profile === null ? "" : `. It would use the Profile '${profile}'`;
  const preview = command.plan === undefined ? "" : "; pass --dry-run to preview what it would do";
  return catalogError(
    { outcome: "not_started" },
    {
      code: "CONFIRMATION_REQUIRED",
      message: `${path} needs --yes${preview}${account}`,
      details: null,
    },
  );
}
