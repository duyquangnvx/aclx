import { join } from "node:path";

import { type Cli, defineCli } from "../../../index.ts";
import { testCli } from "../../../testing.ts";
import { type Files, packageWith, skillMd, tempDir } from "./package.ts";

function cliFrom(installRegistry: string | undefined): Cli {
  return defineCli({
    name: "fixture",
    commands: {},
    ...(installRegistry === undefined ? {} : { installRegistry }),
  });
}

export const MARKED = `---
name: fixture-use
description: Use the fixture CLI
---
# Fixture

{{context}}

Run \`fixture greet\`.
`;

type Setup = {
  readonly packageRoot: string;
  readonly home: string;
  readonly cwd: string;
  readonly client: ReturnType<typeof testCli<Cli>>;
};

export async function setup(
  files: Files = { "skills/fixture-use/SKILL.md": skillMd("fixture-use") },
  installRegistry?: string,
): Promise<Setup> {
  const cli = cliFrom(installRegistry);
  const packageRoot = await packageWith(files);
  const home = await tempDir();
  const cwd = await tempDir();
  return { packageRoot, home, cwd, client: testCli(cli, { packageRoot, home, cwd }) };
}

export function dirsOf(home: string, skill = "fixture-use"): readonly string[] {
  return [".agents", ".claude"].map((harness) => join(home, harness, "skills", skill));
}

export async function statesOf(client: {
  run: (argv: readonly string[]) => Promise<{ envelope: unknown }>;
}): Promise<readonly string[]> {
  const { envelope } = await client.run(["self", "skills", "status"]);
  if (
    typeof envelope !== "object" ||
    envelope === null ||
    !("data" in envelope) ||
    !Array.isArray(envelope.data)
  ) {
    throw new Error("Expected a status Collection");
  }
  return envelope.data.map((row: { state: string }) => row.state);
}
