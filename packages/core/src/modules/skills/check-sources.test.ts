import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { defineCli } from "../../index.ts";
import { checkCli } from "../../testing.ts";
import { packageWith, skillMd } from "./tests/package.ts";

const cli = defineCli({ name: "fixture", commands: {} });

describe("checkCli on the Skill sources", () => {
  test("reports each invalid one and passes the valid one between them", async () => {
    const packageRoot = await packageWith({
      "skills/a-renamed/SKILL.md": skillMd("other"),
      "skills/b-sound/SKILL.md": skillMd("b-sound", "{{context}}\n"),
      "skills/c-empty/README.md": "No SKILL.md here.\n",
    });

    expect(await checkCli(cli, { packageRoot })).toEqual([
      {
        path: "",
        message: `A Skill source is invalid: Expected the name in ${join(packageRoot, "skills", "a-renamed", "SKILL.md")} to be 'a-renamed', its directory, got 'other'`,
        thrown: expect.any(Error) as unknown,
      },
      {
        path: "",
        message: `A Skill source is invalid: Expected a Skill source file at ${join(packageRoot, "skills", "c-empty", "SKILL.md")}`,
        thrown: expect.any(Error) as unknown,
      },
    ]);
  });

  test.each([
    ["upper case", "Fixture"],
    ["an underscore", "fixture_use"],
    ["a hyphen at the start", "-fixture"],
    ["a hyphen at the end", "fixture-"],
    ["two hyphens in a row", "fixture--use"],
    ["65 characters", "a".repeat(65)],
  ])("reports a name with %s", async (_, name) => {
    const packageRoot = await packageWith({ [`skills/${name}/SKILL.md`]: skillMd(`"${name}"`) });

    expect(await checkCli(cli, { packageRoot })).toEqual([
      {
        path: "",
        message: `A Skill source is invalid: Expected a name of 1 to 64 lowercase letters, digits and single hyphens between them in the frontmatter of ${join(packageRoot, "skills", name, "SKILL.md")}`,
        thrown: expect.any(Error) as unknown,
      },
    ]);
  });

  test("passes a name of 64 characters with digits and hyphens", async () => {
    const name = `4-${"a".repeat(62)}`;
    const packageRoot = await packageWith({ [`skills/${name}/SKILL.md`]: skillMd(name) });

    expect(await checkCli(cli, { packageRoot })).toEqual([]);
  });

  test.each([
    ["no description", ""],
    ["an empty description", 'description: ""\n'],
    ["a blank description", 'description: "  "\n'],
    ["a description that is not text", "description: 42\n"],
    ["a description of 1025 characters", `description: ${"é".repeat(1025)}\n`],
  ])("reports %s", async (_, line) => {
    const packageRoot = await packageWith({
      "skills/fixture-use/SKILL.md": `---\nname: fixture-use\n${line}---\nUse the CLI.\n`,
    });

    expect(await checkCli(cli, { packageRoot })).toEqual([
      {
        path: "",
        message: `A Skill source is invalid: Expected a description of 1 to 1024 characters in the frontmatter of ${join(packageRoot, "skills", "fixture-use", "SKILL.md")}`,
        thrown: expect.any(Error) as unknown,
      },
    ]);
  });

  test("passes a description of 1024 characters, an emoji counting as one", async () => {
    const packageRoot = await packageWith({
      "skills/fixture-use/SKILL.md": `---\nname: fixture-use\ndescription: ${"🎧".repeat(1024)}\n---\n`,
    });

    expect(await checkCli(cli, { packageRoot })).toEqual([]);
  });

  test("names the SKILL.md whose YAML refers to an anchor it does not set", async () => {
    const packageRoot = await packageWith({
      "skills/fixture-use/SKILL.md": "---\nname: fixture-use\ndescription: *orders\n---\n",
    });

    expect(await checkCli(cli, { packageRoot })).toMatchObject([
      {
        message: expect.stringContaining(
          `A Skill source is invalid: Expected valid YAML frontmatter in ${join(packageRoot, "skills", "fixture-use", "SKILL.md")}: `,
        ) as unknown,
      },
    ]);
  });

  test("reports only the first fault of a Skill source", async () => {
    const packageRoot = await packageWith({
      "skills/Fixture/SKILL.md": "---\nname: Fixture\n---\n",
    });

    expect(await checkCli(cli, { packageRoot })).toMatchObject([
      {
        message: `A Skill source is invalid: Expected a name of 1 to 64 lowercase letters, digits and single hyphens between them in the frontmatter of ${join(packageRoot, "skills", "Fixture", "SKILL.md")}`,
      },
    ]);
  });

  test("reports an empty name", async () => {
    const packageRoot = await packageWith({ "skills/fixture-use/SKILL.md": skillMd('""') });

    expect(await checkCli(cli, { packageRoot })).toMatchObject([
      {
        message: `A Skill source is invalid: Expected a name of 1 to 64 lowercase letters, digits and single hyphens between them in the frontmatter of ${join(packageRoot, "skills", "fixture-use", "SKILL.md")}`,
      },
    ]);
  });

  test("reports frontmatter that holds no fields", async () => {
    const packageRoot = await packageWith({
      "skills/fixture-use/SKILL.md": "---\n---\nUse the CLI.\n",
    });

    expect(await checkCli(cli, { packageRoot })).toMatchObject([
      {
        message: `A Skill source is invalid: Expected a name and a description in the frontmatter of ${join(packageRoot, "skills", "fixture-use", "SKILL.md")}`,
      },
    ]);
  });

  test("reports a skills directory without a Skill source, such as a SKILL.md placed one level too high", async () => {
    const packageRoot = await packageWith({ "skills/SKILL.md": skillMd("fixture-use") });

    expect(await checkCli(cli, { packageRoot })).toEqual([
      {
        path: "",
        message: `The skills directory holds no Skill source: Expected a directory with a SKILL.md in ${join(packageRoot, "skills")}`,
      },
    ]);
  });

  test("ignores a file beside a valid Skill source", async () => {
    const packageRoot = await packageWith({
      "skills/README.md": "About the skills.\n",
      "skills/fixture-use/SKILL.md": skillMd("fixture-use"),
    });

    expect(await checkCli(cli, { packageRoot })).toEqual([]);
  });

  test("passes a CLI without skills, and one that turned them off", async () => {
    const without = await packageWith({});
    const off = await packageWith({ "skills/wrong/SKILL.md": skillMd("other") });

    expect(await checkCli(cli, { packageRoot: without })).toEqual([]);
    expect(await checkCli({ ...cli, skills: false }, { packageRoot: off })).toEqual([]);
  });
});
