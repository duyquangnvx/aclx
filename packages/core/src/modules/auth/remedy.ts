import { bashLine, renderInput } from "../binding/binding.ts";
import { type AuthDeclaration, tokenVariable, waitsForPerson } from "../definition/auth.ts";
import type { SuggestedCommand } from "../envelope/catalog.ts";

type SigningCli = {
  readonly name: string;
  readonly auth: Pick<AuthDeclaration, "methods">;
};

function loginCommand(cliName: string, profile: string | null): SuggestedCommand {
  const words = [cliName, "self", "auth", "login"];
  const rendered = renderInput({}, undefined, words, {}, profile === null ? {} : { profile });
  return { command: bashLine(rendered), argv: rendered.argv };
}

function howToGiveToken({ command }: SuggestedCommand): string {
  return `Ask the user to put an access token in a file and give its path to '${command} --token-file <path>'`;
}

function howToReplace(variable: string): string {
  return `The token came from ${variable}, so ask the user to set that variable to another one`;
}

function howToRun({ command }: SuggestedCommand): string {
  return `Run '${command}' and show the user the link that it returns`;
}

function sentences(first: string, second: string): string {
  return `${first}${/[.!?]$/v.test(first) ? "" : "."} ${second}`;
}

type Unsigned = {
  readonly problem: string;
  readonly profile: string | null;
  readonly variable: string | null;
  readonly takesCommand: boolean;
};

type Remedied = { readonly message: string; readonly command: SuggestedCommand | null };

/** Says how to get a Run another token than the one it has, which came from `variable`, or else from the Sign-in of its Profile, if there is one. The `message` is the `problem` with what the `command` does not say, which is all of it when the failure does not take one. */
export function remedied(
  { name, auth }: SigningCli,
  { problem, profile, variable, takesCommand }: Unsigned,
): Remedied {
  if (variable !== null) {
    return { message: sentences(problem, howToReplace(variable)), command: null };
  }
  const login = loginCommand(name, profile);
  const howToSignIn = waitsForPerson(auth.methods) ? howToRun(login) : howToGiveToken(login);
  const commandSaysIt = takesCommand && waitsForPerson(auth.methods);
  const advice = [
    ...(commandSaysIt ? [] : [howToSignIn]),
    ...(profile === null ? [`The user can also set ${tokenVariable(name)} for one call`] : []),
  ];
  return {
    message: advice.reduce(sentences, problem),
    command: takesCommand ? login : null,
  };
}
