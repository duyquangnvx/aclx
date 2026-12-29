import { z } from "zod";

import { type PublicPackage, registryFlags } from "../../resources/npm-package.ts";

export const SKILL_FILE = "SKILL.md";
const MARKER = "{{context}}";
const FRONTMATTER = /^---\r?\n(?:(?<yaml>[\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/v;
const ALLOWED_TOOLS = "allowed-tools";

const NAME_LENGTH = 64;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/v;

const DESCRIPTION_LENGTH = 1024;
const DESCRIPTION_RULE = `a description of 1 to ${String(DESCRIPTION_LENGTH)} characters`;

const FIELDS = "a name and a description";

const Frontmatter = z.looseObject(
  {
    name: z
      .string("a string name")
      .refine(
        (name) => name.length <= NAME_LENGTH && NAME.test(name),
        `a name of 1 to ${String(NAME_LENGTH)} lowercase letters, digits and single hyphens between them`,
      ),
    description: z
      .string(DESCRIPTION_RULE)
      .refine(
        (text) => text.trim() !== "" && Array.from(text).length <= DESCRIPTION_LENGTH,
        DESCRIPTION_RULE,
      ),
  },
  FIELDS,
);

/** The CLI a skill is rendered for: its binary and the package that brings it, null when no registry holds it. */
export type RenderTarget = { readonly bin: string; readonly npmPackage: PublicPackage | null };

function contextLines({ bin, npmPackage }: RenderTarget, ending: string): string {
  const command =
    npmPackage === null
      ? ""
      : ` with ${["npm", "install", "-g", ...registryFlags(npmPackage), npmPackage.name].join(" ")}`;
  return [
    `!\`${bin} --context 2>/dev/null || echo '${bin} is not on PATH: install it${command}'\``,
    "",
    `If no JSON appears above, run \`${bin} --context\` before anything else.`,
  ].join(ending);
}

type Yaml = typeof import("yaml");

function frontmatterValue(document: ReturnType<Yaml["parseDocument"]>, where: string): unknown {
  const [problem] = document.errors;
  if (problem !== undefined) {
    throw new Error(`Expected valid YAML frontmatter in ${where}: ${problem.message}`);
  }
  try {
    return document.toJS();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Expected valid YAML frontmatter in ${where}: ${detail}`, { cause: error });
  }
}

function mergeRule(
  document: ReturnType<Yaml["parseDocument"]>,
  yaml: Yaml,
  rule: string,
  where: string,
): void {
  const tools: unknown = document.get(ALLOWED_TOOLS);
  if (tools === undefined || tools === null) {
    document.set(ALLOWED_TOOLS, rule);
  } else if (typeof tools === "string") {
    if (!tools.includes(rule))
      document.set(ALLOWED_TOOLS, `${tools}${tools.includes(",") ? ", " : " "}${rule}`);
  } else if (yaml.isSeq(tools)) {
    if (!tools.items.some((item) => yaml.isScalar(item) && item.value === rule)) tools.add(rule);
  } else {
    throw new TypeError(`Expected ${ALLOWED_TOOLS} in ${where} to be a string or a list`);
  }
}

/**
 * Renders a Skill source's `SKILL.md` for `target`: checks its `name` and `description` by the rules of
 * https://agentskills.io/specification and replaces the one `{{context}}` line, adding the context command to
 * `allowed-tools`. Without the marker the text is unchanged. Throws on an invalid source.
 */
export async function renderSkillFile(
  text: string,
  skill: string,
  target: RenderTarget,
  where: string,
): Promise<string> {
  const match = FRONTMATTER.exec(text);
  if (match === null) {
    throw new Error(`Expected ${where} to start with YAML frontmatter between --- lines`);
  }
  const yaml = await import("yaml");
  const document = yaml.parseDocument(match.groups?.yaml ?? "");
  const parsed = Frontmatter.safeParse(frontmatterValue(document, where));
  if (!parsed.success) {
    const expected = parsed.error.issues[0]?.message ?? FIELDS;
    throw new Error(`Expected ${expected} in the frontmatter of ${where}`);
  }
  if (parsed.data.name !== skill) {
    throw new Error(
      `Expected the name in ${where} to be '${skill}', its directory, got '${parsed.data.name}'`,
    );
  }
  const afterFrontmatter = text.slice(match[0].length);
  const lines = afterFrontmatter.split("\n");
  const markers = lines.flatMap((line, index) => (line.trim() === MARKER ? [index] : []));
  if (markers.length > 1) {
    throw new Error(
      `Expected at most one ${MARKER} line in ${where}, got ${String(markers.length)}`,
    );
  }
  const [marker] = markers;
  if (marker === undefined) return text;
  const ending = match[0].startsWith("---\r\n") ? "\r\n" : "\n";
  const markerEnding = lines[marker]?.endsWith("\r") === true ? "\r\n" : "\n";
  const context = `${contextLines(target, markerEnding)}${markerEnding === "\r\n" ? "\r" : ""}`;
  mergeRule(document, yaml, `Bash(${target.bin} --context)`, where);
  const frontmatter = document.toString({ lineWidth: 0 }).replaceAll("\n", ending);
  return `---${ending}${frontmatter}---${ending}${lines.with(marker, context).join("\n")}`;
}
