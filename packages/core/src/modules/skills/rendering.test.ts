import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { skillMd, writeFiles } from "./tests/package.ts";
import { dirsOf, MARKED, setup, statesOf } from "./tests/setup.ts";

async function fallbackOf(
  packageJson: Readonly<Record<string, unknown>>,
  installRegistry?: string,
): Promise<string> {
  const files = {
    "skills/fixture-use/SKILL.md": MARKED,
    "package.json": JSON.stringify({ version: "1.0.0", ...packageJson }),
  };
  const { home, client } = await setup(files, installRegistry);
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

  test.each([
    ["for the scope of the package", "@acme/fixture-cli", "--@acme:registry="],
    ["for every package when the name has no scope", "fixture-cli", "--registry="],
  ])("names the registry that the package publishes to, %s", async (_, name, flag) => {
    const publishConfig = { registry: "https://npm.acme.example" };

    expect(await fallbackOf({ name, publishConfig })).toBe(
      `fixture is not on PATH: install it with npm install -g ${flag}https://npm.acme.example/ ${name}`,
    );
  });

  test.each(["https://publish.acme.example/", "ssh://publish.acme.example/"])(
    "names the registry that the CLI is installed from when the package publishes to %s",
    async (registry) => {
      const packageJson = { name: "@acme/fixture-cli", publishConfig: { registry } };

      expect(await fallbackOf(packageJson, "https://npm.acme.example")).toBe(
        "fixture is not on PATH: install it with npm install -g --@acme:registry=https://npm.acme.example/ @acme/fixture-cli",
      );
    },
  );

  test("names no registry when the CLI is installed from npm's default one, wherever it publishes to", async () => {
    const packageJson = {
      name: "@acme/fixture-cli",
      publishConfig: { registry: "https://publish.acme.example/" },
    };

    expect(await fallbackOf(packageJson, "https://registry.npmjs.org")).toBe(
      "fixture is not on PATH: install it with npm install -g @acme/fixture-cli",
    );
  });

  test("gives no command for a private package, though the CLI names where it is installed from", async () => {
    const packageJson = { name: "@acme/fixture-cli", private: true };

    expect(await fallbackOf(packageJson, "https://npm.acme.example/")).toBe(
      "fixture is not on PATH: install it",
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

  test.each([
    ["would end the quotes", "https://npm.acme.example/a'b/"],
    ["would end the line", "https://npm.acme.example/?a=`id`"],
    ["a shell would expand once it is copied", "https://npm.acme.example/$(id)/"],
    ["a shell would split once it is copied", "https://npm.acme.example/a;b&c/"],
    ["zsh would take for a pattern", "http://[::1]:4873/"],
    ["holds a password", "https://ana:s3cret@npm.acme.example/"],
    ["is not on HTTP", "ssh://npm.acme.example/"],
    ["is not text", 42],
    ["is null", null],
  ])("gives no command for a registry that %s", async (_, registry) => {
    const publishConfig = { registry };

    expect(await fallbackOf({ name: "@acme/fixture-cli", publishConfig })).toBe(
      "fixture is not on PATH: install it",
    );
  });

  test.each([
    ["https://npm.acme.example/a`b/", "https://npm.acme.example/a%60b/"],
    [" https://npm.acme.example/a\n", "https://npm.acme.example/a"],
    ["https://münchen.example/", "https://xn--mnchen-3ya.example/"],
    [
      "https://pkgs.dev.azure.com/acme/_packaging/feed@Local/npm/registry/",
      "https://pkgs.dev.azure.com/acme/_packaging/feed@Local/npm/registry/",
    ],
    ["https://npm.acme.example:8443/~ana/a%2Fb/", "https://npm.acme.example:8443/~ana/a%2Fb/"],
  ])("writes the registry %j as %s", async (registry, written) => {
    const publishConfig = { registry };

    expect(await fallbackOf({ name: "@acme/fixture-cli", publishConfig })).toBe(
      `fixture is not on PATH: install it with npm install -g --@acme:registry=${written} @acme/fixture-cli`,
    );
  });

  test.each([
    ["the scope's own before the one for every package", "@acme/fixture-cli", "--@acme:registry="],
    ["the one for every package when the name has no scope", "fixture-cli", "--registry="],
  ])("chooses the registry as npm does when it publishes: %s", async (_, name, flag) => {
    const publishConfig = {
      registry: name.startsWith("@") ? "https://other.example/" : "https://npm.acme.example/",
      "@acme:registry": name.startsWith("@")
        ? "https://npm.acme.example/"
        : "https://other.example/",
      "@else:registry": "https://else.example/",
    };

    expect(await fallbackOf({ name, publishConfig })).toBe(
      `fixture is not on PATH: install it with npm install -g ${flag}https://npm.acme.example/ ${name}`,
    );
  });

  test.each([
    ["@acme/fixture-cli", { registry: "https://registry.npmjs.org/" }],
    ["fixture-cli", { registry: "HTTPS://Registry.npmjs.org:443" }],
    [
      "@acme/fixture-cli",
      { "@acme:registry": "https://registry.npmjs.org", registry: "https://other.example/" },
    ],
  ])(
    "leaves npm's default registry out, which a mirror of the person may stand in for: %s, %j",
    async (name, publishConfig) => {
      expect(await fallbackOf({ name, publishConfig })).toBe(
        `fixture is not on PATH: install it with npm install -g ${name}`,
      );
    },
  );

  test("does not depend on the CLI's version", async () => {
    const { packageRoot, client } = await setup({ "skills/fixture-use/SKILL.md": MARKED });
    await client.run(["self", "skills", "install"]);
    await writeFiles(packageRoot, { "package.json": JSON.stringify({ version: "2.0.0" }) });

    expect(await statesOf(client)).toEqual(["current", "current"]);
  });
});
