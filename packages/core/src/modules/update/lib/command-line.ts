import { bashLine } from "../../binding/binding.ts";

const EXPANDED_IN_DOUBLE_QUOTES = /[$`]/v;

function bashWord(word: string): string {
  return bashLine({ argv: [word], stdin: null });
}

function windowsWord(word: string): string {
  const quoted = bashWord(word);
  const inDoubleQuotes = quoted !== word && !EXPANDED_IN_DOUBLE_QUOTES.test(word);
  return inDoubleQuotes ? `"${word}"` : quoted;
}

/** Writes a command for the shells of the platform: a POSIX shell, or on Windows cmd, PowerShell and Bash alike. A backslash means something else in each of those three, so a Windows path is to come with slashes. */
export function commandLine(argv: readonly string[], platform: NodeJS.Platform): string {
  return argv.map(platform === "win32" ? windowsWord : bashWord).join(" ");
}
