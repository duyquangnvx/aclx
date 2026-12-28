import { bashLine, renderInput } from "../binding/binding.ts";
import { type AuthDeclaration, waitsForPerson } from "../definition/auth.ts";
import type { SuggestedCommand } from "../envelope/catalog.ts";

type SigningCli = {
  readonly name: string;
  readonly auth: Pick<AuthDeclaration, "methods">;
};

export function loginCommand(cliName: string, profile: string | null): SuggestedCommand {
  const words = [cliName, "self", "auth", "login"];
  const rendered = renderInput({}, undefined, words, {}, profile === null ? {} : { profile });
  return { command: bashLine(rendered), argv: rendered.argv };
}

export function howToGiveToken({ command }: SuggestedCommand): string {
  return `Ask the user to put an access token in a file and give its path to '${command} --token-file <path>'`;
}

export function howToReplace(variable: string): string {
  return `The token came from ${variable}, so ask the user to set that variable to another one`;
}

type Remedy = { readonly advice: string | null; readonly command: SuggestedCommand | null };

/** What gets a Run another token after the service refused the one it has, which came from `variable`, or else from the Sign-in of its Profile. The `advice` is what the command does not say by itself. */
export function remedyFor(
  { name, auth }: SigningCli,
  { profile, variable }: { readonly profile: string | null; readonly variable: string | null },
): Remedy {
  if (variable !== null) {
    return { advice: howToReplace(variable), command: null };
  }
  const command = loginCommand(name, profile);
  return { advice: waitsForPerson(auth.methods) ? null : howToGiveToken(command), command };
}
