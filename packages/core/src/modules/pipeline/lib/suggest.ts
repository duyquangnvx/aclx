import { z } from "zod";

import {
  bashLine,
  describeBinding,
  jsonProblem,
  parsesAsInput,
  renderInput,
  type Shape,
} from "../../binding/binding.ts";
import type { Secrets } from "../../binding/secrets.ts";
import { resolveCommand } from "../../command-tree/resolve.ts";
import type { Commands } from "../../command-tree/tree.ts";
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

function secretProblem(
  command: LoadedCommand,
  input: Suggestion["input"],
  secrets: Secrets,
): string | null {
  const needed = describeBinding(command.input ?? {}, command.cli).find(
    ({ key, secret, required }) => {
      const value = input[key];
      return secret && (value === undefined ? required : value !== null);
    },
  );
  if (needed !== undefined) {
    return `it needs a value for '${needed.key}', which cli.secret keeps off the command line`;
  }
  return secrets.areIn(input) ? "its input holds a secret this Run was given" : null;
}

type Suggesting = {
  readonly cli: Cli;
  readonly commands: Commands;
  readonly cancellation: Cancellation;
  readonly secrets: Secrets;
  readonly profile: string | null;
};

/** Loads the one command a handler suggests, out of `commands`, and renders it for Bash and as argv, with the Profile it names or else that of the Run; any step that fails drops it with a warning that never carries a thrown message. */
export async function renderSuggestion(
  { cli, commands, cancellation, secrets, profile: ofTheRun }: Suggesting,
  suggestion: Suggestion,
): Promise<Suggested> {
  const { path, input, profile = ofTheRun } = suggestion;
  const words = path.split(" ");
  const resolution = resolveCommand(commands, words);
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
  const secret = secretProblem(command, input, secrets);
  if (secret !== null) return dropped(path, secret);
  const shape = command.input ?? {};
  const refused = schemaProblem(shape, input);
  if (refused !== null) return dropped(path, refused);
  if (jsonProblem(input) !== null) {
    return dropped(path, "the suggested input holds a value that is not JSON");
  }
  const flags = profile === null ? {} : { profile };
  let rendered: ReturnType<typeof renderInput>;
  try {
    rendered = renderInput(shape, command.cli, [cli.name, ...words], input, flags);
  } catch {
    return dropped(path, "the suggested input could not be rendered as a command line");
  }
  const line = { command: bashLine(rendered), argv: rendered.argv };
  if (rendered.stdin === null) return { ok: true, command: line };
  const stdin = INPUT_DOCUMENT.parse(JSON.parse(rendered.stdin));
  return { ok: true, command: { ...line, stdin } };
}
