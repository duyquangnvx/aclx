import type { Page } from "./pages.ts";

const FENCE = "```";
const FENCE_LINE = /^\s*(?:`{3}|~{3})/u;
const OPENING = /^`{3}(?<language>[^`]*)$/u;

const LANGUAGES: readonly string[] = ["ts", "sh", "json", "md", "text"];

/** A fenced code block of a page; `at` is the page and the line where it starts. */
export interface Fence {
  readonly at: string;
  readonly language: string;
  readonly lines: readonly string[];
}

function opened(line: string, at: string): string {
  const language = OPENING.exec(line)?.groups?.["language"];
  if (language === undefined) {
    throw new Error(`${at}: Expected a fence of three backticks at the start of the line`);
  }
  if (!LANGUAGES.includes(language)) {
    throw new Error(`${at}: Expected a code block in ts, sh, json, md or text, got '${language}'`);
  }
  return language;
}

/** The fenced code blocks of a page, in order. Throws on a fence it cannot read. */
export function fencesIn({ name, markdown }: Page): readonly Fence[] {
  const fences: Fence[] = [];
  let open: { readonly at: string; readonly language: string; readonly lines: string[] } | null =
    null;
  for (const [index, line] of markdown.split("\n").entries()) {
    const at = `${name}:${String(index + 1)}`;
    if (open === null) {
      if (FENCE_LINE.test(line)) open = { at, language: opened(line, at), lines: [] };
    } else if (line === FENCE) {
      fences.push(open);
      open = null;
    } else {
      open.lines.push(line);
    }
  }
  if (open !== null) throw new Error(`${open.at}: Expected the code block to end`);
  return fences;
}
