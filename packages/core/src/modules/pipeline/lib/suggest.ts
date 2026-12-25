import { z } from "zod";

import {
  bashLine,
  jsonProblem,
  parsesAsInput,
  renderInput,
  type Shape,
} from "../../binding/binding.ts";
import { resolveCommand } from "../../command-tree/resolve.ts";
import { type Cli, type LoadedCommand, loadedCommand } from "../../definition/define.ts";
import type { SuggestedCommand } from "../../envelope/catalog.ts";
import type { Warning } from "../../envelope/envelope.ts";
import type { Suggestion } from "../../envelope/suggestion.ts";
import type { Cancellation } from "./cancellation.ts";

export type Suggested =
  | { readonly ok: true; readonly command: SuggestedCommand }
  | { readonly ok: false; readonly warning: Warning };

const WARNING_CODE = "NEXT_FAILED";

const INPUT_DOCUMENT = z.record(z.string(), z.json());

/** The warning that replaces a suggested command the framework drops. */
export function droppedSuggestion(path: string, problem: string): Warning {
  return { code: WARNING_CODE, message: `Dropped the suggested command '${path}': ${problem}` };
}

function dropped(path: string, problem: string): Suggested {
  return { ok: false, warning: droppedSuggestion(path, problem) };
}

function schemaProblem(shape: Shape, input: Suggestion["input"]): string | null {
  try {
    return parsesAsInput(shape, input)
      ? null
      : "the suggested input does not pass its input schema";
  } catch {
    return "its input schema threw while the framework checked the suggested input";
  }
}

/** Loads the one command a handler suggests and renders it for Bash and as argv; any step that fails drops it with a warning that never carries a thrown message. */
export async function renderSuggestion(
  cli: Cli,
  suggestion: Suggestion,
  cancellation: Cancellation,
): Promise<Suggested> {
  const { path, input } = suggestion;
  const words = path.split(" ");
  const resolution = resolveCommand(cli.commands, words);
  if (resolution.kind === "unknown" || resolution.rest.length > 0) {
    return dropped(path, `it is not a command of ${cli.name}`);
  }
  let module: Awaited<ReturnType<typeof resolution.load>>;
  let command: LoadedCommand;
  try {
    module = await cancellation.wait(resolution.load);
    command = loadedCommand(path, module.default);
  } catch {
    return dropped(path, "its module could not be loaded");
  }
  if (module.input !== command.input) {
    return dropped(path, "its module's input export is not the input it passes to defineCommand");
  }
  const shape = command.input ?? {};
  const refused = schemaProblem(shape, input);
  if (refused !== null) return dropped(path, refused);
  if (jsonProblem(input) !== null) {
    return dropped(path, "the suggested input holds a value that is not JSON");
  }
  let rendered: ReturnType<typeof renderInput>;
  try {
    rendered = renderInput(shape, command.cli, [cli.name, ...words], input);
  } catch {
    return dropped(path, "the suggested input could not be rendered as a command line");
  }
  const line = { command: bashLine(rendered), argv: rendered.argv };
  if (rendered.stdin === null) return { ok: true, command: line };
  const stdin = INPUT_DOCUMENT.parse(JSON.parse(rendered.stdin));
  return { ok: true, command: { ...line, stdin } };
}
