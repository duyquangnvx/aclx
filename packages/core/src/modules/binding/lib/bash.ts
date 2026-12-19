import type { RenderedCall } from "./render.ts";

const SAFE_WORD = /^[\w%+,.\/:=@\-]+$/v;

const HEREDOC_DELIMITER = "ACLX_INPUT";

function quoteWord(word: string): string {
  return SAFE_WORD.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`;
}

/** Writes a rendered call as one Bash command; stdin, one line of JSON, goes in a quoted heredoc so Bash expands nothing in it. */
export function bashLine(call: RenderedCall): string {
  const line = call.argv.map(quoteWord).join(" ");
  if (call.stdin === null) return line;
  return `${line} <<'${HEREDOC_DELIMITER}'\n${call.stdin}${HEREDOC_DELIMITER}`;
}
