import type { LoadedCommand } from "../../definition/define.ts";
import { type CatalogError, deriveStrategy } from "../../envelope/catalog.ts";
import { catalogError } from "../../envelope/envelope.ts";

export function needsConfirmation(
  command: LoadedCommand,
  input: Readonly<Record<string, unknown>>,
): boolean {
  const { execution } = command;
  if (execution.effect === "read") return false;
  const { confirm = execution.effect === "destructive" } = execution;
  return typeof confirm === "boolean" ? confirm : confirm(input);
}

export function confirmationRequired(path: string, command: LoadedCommand): CatalogError {
  const preview = command.plan === undefined ? "" : "; pass --dry-run to preview what it would do";
  return catalogError({
    code: "CONFIRMATION_REQUIRED",
    message: `${path} needs --yes${preview}`,
    outcome: "not_started",
    strategy: deriveStrategy("CONFIRMATION_REQUIRED", "not_started", undefined),
    details: null,
  });
}
