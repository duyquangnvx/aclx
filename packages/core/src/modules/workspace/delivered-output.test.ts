import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { defineCli, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { tempDir } from "./tests/temp-dir.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

async function deliver(output: z.core.$ZodType, value: unknown) {
  const cwd = await tempDir();
  const command: LoadedCommand = {
    description: "Return files",
    output,
    execution: { effect: "read" },
    errors: [],
    run: () => value,
  };
  const cli = defineCli({
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  });
  const result = await testCli(cli, { cwd }).run(["cmd"]);
  const artifact = (name: string) => join(cwd, ".fixture", "artifacts", RUN_ID, name);
  return { ...result, artifact };
}

describe("an output that holds a Resource type", () => {
  test("delivers its file when the same union option transforms another field", async () => {
    const output = z.union([
      z.object({ title: z.string().transform((title) => title.length), log: t.file() }),
      z.null(),
    ]);
    const { envelope, artifact } = await deliver(output, { title: "three", log: bytes("x") });
    const path = artifact("log.bin");

    expect(envelope).toMatchObject({ ok: true, data: { title: 5, log: { path, size: 1 } } });
    expect(await readFile(path, "utf8")).toBe("x");
  });

  test("runs its own checks and transforms once", async () => {
    const calls: string[] = [];
    const title = z
      .string()
      .refine(() => calls.push("refine") > 0)
      .transform((text) => {
        calls.push("transform");
        return text;
      });
    const parts = z.array(z.union([z.object({ title, log: t.file() }), z.string()]));
    const { exitCode } = await deliver(z.object({ parts }), {
      parts: ["inline", { title: "a", log: bytes("x") }],
    });

    expect(exitCode).toBe(0);
    expect(calls).toEqual(["refine", "transform"]);
  });

  test("lists its Artifacts in the order of the schema, whatever order the handler returned", async () => {
    const output = z.object({
      logs: z.array(z.union([z.string(), z.object({ out: t.file(), err: t.file().nullable() })])),
      whole: t.file().optional(),
      last: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("none") }),
        z.object({ kind: z.literal("file"), file: t.file() }),
      ]),
    });
    const { envelope, artifacts, artifact } = await deliver(output, {
      last: { file: bytes("5"), kind: "file" },
      whole: bytes("4"),
      logs: ["inline", { err: bytes("2"), out: bytes("1") }, { out: bytes("3"), err: null }],
    });
    const [out, err, second, whole, file] = artifacts;

    expect(artifacts.map(({ path }) => path)).toEqual(
      ["logs-1-out.bin", "logs-1-err.bin", "logs-2-out.bin", "whole.bin", "last-file.bin"].map(
        artifact,
      ),
    );
    expect(envelope).toMatchObject({
      ok: true,
      data: {
        logs: ["inline", { out, err }, { out: second, err: null }],
        whole,
        last: { kind: "file", file },
      },
    });
  });

  test("whose plain data refers to itself is INTERNAL for what JSON says of it", async () => {
    const plain: Record<string, unknown> = {};
    plain["self"] = plain;
    const output = z.object({ plain: z.unknown(), log: t.file() });
    const { envelope, thrown } = await deliver(output, { plain, log: bytes("x") });

    expect(envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(String(thrown)).toMatch(/^TypeError: Converting circular structure to JSON/u);
  });
});
