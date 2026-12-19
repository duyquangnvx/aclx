import { existsSync, readdirSync, readFileSync } from "node:fs";

import { parse } from "yaml";
import { z } from "zod";

const SKILLS_DIR = ".agents/skills";
const DESCRIPTION_LIMIT = 1024;
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u;

const frontmatterSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1).max(DESCRIPTION_LIMIT),
});

function parseYaml(block: string): { ok: true; data: unknown } | { ok: false; message: string } {
  try {
    return { ok: true, data: parse(block) };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error),
    };
  }
}

function skillProblems(name: string): string[] {
  const doc = `${SKILLS_DIR}/${name}/SKILL.md`;
  if (!existsSync(doc)) return [`${doc}: missing; every folder in ${SKILLS_DIR}/ is a skill`];
  const block = FRONTMATTER.exec(readFileSync(doc, "utf8"))?.[1];
  if (block === undefined)
    return [`${doc}: expected YAML frontmatter between --- lines at the top`];
  const yaml = parseYaml(block);
  if (!yaml.ok) {
    return [
      `${doc}: frontmatter is not valid YAML (${yaml.message}); quote a value that contains ": "`,
    ];
  }
  const parsed = frontmatterSchema.safeParse(yaml.data);
  if (!parsed.success) {
    return parsed.error.issues.map(
      (issue) => `${doc}: frontmatter ${issue.path.join(".")} ${issue.message}`,
    );
  }
  return parsed.data.name === name
    ? []
    : [`${doc}: frontmatter name is "${parsed.data.name}", expected "${name}", the folder name`];
}

const skills = existsSync(SKILLS_DIR)
  ? readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted()
  : [];

const problems = skills.flatMap(skillProblems);
for (const problem of problems) process.stderr.write(`${problem}\n`);
process.exitCode = problems.length === 0 ? 0 : 1;
