import { describe, expect, test } from "vitest";

import { defineCli } from "../../index.ts";
import { testCli } from "../../testing.ts";

const BROKEN = new Error("the module is broken");

const cli = defineCli({
  name: "fixture",
  commands: {
    broken: async () => {
      throw BROKEN;
    },
  },
});

describe("--debug, for a command whose module does not load", () => {
  test.each([["--debug"], ["--debug=true"]])("prints the error for %s", async (flag) => {
    const { stderr, thrown } = await testCli(cli).run(["broken", flag]);

    expect(thrown).toBe(BROKEN);
    expect(stderr).toContain("Error: the module is broken");
  });

  test.each([[[]], [["--debug=false"]], [["--", "--debug"]]])(
    "prints only the Envelope for %j",
    async (argv) => {
      const { stderr } = await testCli(cli).run(["broken", ...argv]);

      expect(stderr).not.toContain("the module is broken");
    },
  );
});
