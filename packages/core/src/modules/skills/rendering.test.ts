import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { skillMd, writeFiles } from "./tests/package.ts";
import { dirsOf, MARKED, setup, statesOf } from "./tests/setup.ts";

async function fallbackOf(packageJson: Readonly<Record<string, unknown>>): Promise<string> {
  const { home, client } = await setup({
    "skills/fixture-use/SKILL.md": MARKED,
    "package.json": JSON.stringify({ version: "1.0.0", ...packageJson }),
  });
  await client.run(["self", "skills", "install"]);
  const rendered = await readFile(join(dirsOf(home)[0] ?? "", "SKILL.md"), "utf8");
  const line = rendered.split("\n").find((text) => text.startsWith("!")) ?? "";
  const [, message = line] =
    /^!`fixture --context 2>\/dev\/null \|\| echo '(.*)'`$/v.exec(line) ?? [];
  return message;
}

describe("rendering", () => {
  test.each([
    [
      "a string",
      "allowed-tools: Read Grep\n",
      "allowed-tools: Read Grep Bash(fixture --context)\n",
    ],
    [
      "a comma list",
      "allowed-tools: Read, Grep\n",
      "allowed-tools: Read, Grep, Bash(fixture --context)\n",
    ],
    [
      "a YAML list",
      "allowed-tools:\n  - Read\n",
      "allowed-tools:\n  - Read\n  - Bash(fixture --context)\n",
    ],
    [
      "a string holding the rule",
      "allowed-tools: Bash(fixture --context)\n",
      "allowed-tools: Bash(fixture --context)\n",
    ],
  ])("merges the context rule into allowed-tools given as %s", async (_, before, after) => {
    const { home, client } = await setup({
      "skills/fixture-use/SKILL.md": skillMd("fixture-use", "{{context}}\n", before),
    });

    await client.run(["self", "skills", "install"]);

    expect(await readFile(join(dirsOf(home)[0] ?? "", "SKILL.md"), "utf8")).toContain(
      `description: A skill\n${after}---\n`,
    );
  });

  test("leaves a SKILL.md without the marker byte for byte, frontmatter included", async () => {
    const text =
      "---\nname: fixture-use   # kept\ndescription: A skill\nallowed-tools: Read\n---\nBody {{context}} inline.\n";
    const { home, client } = await setup({ "skills/fixture-use/SKILL.md": text });

    await client.run(["self", "skills", "install"]);

    expect(await readFile(join(dirsOf(home)[0] ?? "", "SKILL.md"), "utf8")).toBe(text);
  });

  test("keeps CRLF line endings around the rendered lines", async () => {
    const text =
      "---\r\nname: fixture-use\r\ndescription: A skill\r\n---\r\nA\r\n{{context}}\r\nB\r\n";
    const { home, client } = await setup({ "skills/fixture-use/SKILL.md": text });

    await client.run(["self", "skills", "install"]);

    const rendered = await readFile(join(dirsOf(home)[0] ?? "", "SKILL.md"), "utf8");
    expect(rendered).toContain(
      "\r\nA\r\n!`fixture --context 2>/dev/null || echo 'fixture is not on PATH: install it'`\r\n\r\nIf no JSON appears above, run `fixture --context` before anything else.\r\nB\r\n",
    );
  });

  test("names the package to install when its name is not the binary's", async () => {
    expect(await fallbackOf({ name: "@acme/fixture-cli" })).toBe(
      "fixture is not on PATH: install it with npm install -g @acme/fixture-cli",
    );
  });

  test("gives no command for a private package, whose name a stranger may hold", async () => {
    expect(await fallbackOf({ name: "@acme/fixture-cli", private: true })).toBe(
      "fixture is not on PATH: install it",
    );
  });

  test.each([
    ["no name", {}],
    ["a name that is not text", { name: 42 }],
    ["a name that would end the quotes", { name: "x'; touch owned; echo '" }],
    ["a name that would end the line", { name: "x`\n" }],
    ["a name that npm reads as an option", { name: "--prefix" }],
    ["a name that npm reads as a GitHub repository", { name: "acme/fixture" }],
    ["a name that npm reads as a URL", { name: "https://example.com/x" }],
  ])("gives no command for a package with %s", async (_, packageJson) => {
    expect(await fallbackOf(packageJson)).toBe("fixture is not on PATH: install it");
  });

  test("does not depend on the CLI's version", async () => {
    const { packageRoot, client } = await setup({ "skills/fixture-use/SKILL.md": MARKED });
    await client.run(["self", "skills", "install"]);
    await writeFiles(packageRoot, { "package.json": JSON.stringify({ version: "2.0.0" }) });

    expect(await statesOf(client)).toEqual(["current", "current"]);
  });
});
