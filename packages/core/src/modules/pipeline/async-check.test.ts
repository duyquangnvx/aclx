import { z } from "zod";
import { expect, test } from "vitest";

import type { Cli } from "../../index.ts";
import { testCli } from "../../testing.ts";
import { cliWith, commandOf } from "./tests/command.ts";

const checked = z.string().refine(async () => Promise.resolve(true));
const one = () => ({ id: "7" });

test.each<[string, Cli, readonly string[]]>([
  ["the input", cliWith(commandOf(one, { input: { id: checked } })), ["--id", "7"]],
  ["output", cliWith(commandOf(one, { output: z.object({ id: checked }) })), []],
  [
    "a Setting",
    cliWith(commandOf(one), {
      settings: { server: checked },
      deps: { load: async () => ({ default: () => ({}) }) },
    }),
    [],
  ],
])("an asynchronous check in %s says what to change", async (_, cli, argv) => {
  const env = { FIXTURE_SERVER: "https://service.example" };

  const result = await testCli(cli, { env }).run(["cmd", ...argv]);

  expect(result).toMatchObject({ exitCode: 5, envelope: { error: { code: "INTERNAL" } } });
  expect(result.thrown).toBeInstanceOf(TypeError);
  expect(result.thrown).toMatchObject({
    message:
      "A schema returned a Promise where it is parsed synchronously. Make every .refine() and .transform() in it synchronous, and check in the handler what has to wait",
    cause: expect.any(z.core.$ZodAsyncError) as unknown,
  });
});
