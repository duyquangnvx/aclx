import { describe, expect, test } from "vitest";
import { z } from "zod";

import { fail } from "../../index.ts";
import { testCli } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { cliWith, commandOf, WRITE } from "./tests/command.ts";

const VALUE = "hunter2-Qx";

const PEM = `-----BEGIN KEY-----\r\nab'c"d\\e\`f\r\n  indented-line\r\n-----END KEY-----`;
const PEM_LINES = ["BEGIN KEY", `ab'c`, `c"d`, "e`f", "indented-line", "END KEY"];

type Run = LoadedCommand["run"];

function protect(password: z.ZodType, run: Run = () => ({ done: true })): LoadedCommand {
  return commandOf(run, {
    input: { page: z.string().optional(), password },
    execution: WRITE,
    errors: ["CONFLICT"],
    cli: { secret: ["password"] },
  });
}

async function given(command: LoadedCommand, value: unknown, argv: readonly string[] = []) {
  const client = testCli(cliWith(command));
  const stdin = JSON.stringify({ password: value });
  const { envelope, stdout, stderr } = await client.run(["cmd", "--input", "-", ...argv], {
    stdin,
  });
  return { envelope, written: stdout + stderr };
}

describe("a check of the app that puts the secret in its message", () => {
  test("has it replaced there, and keeps the rest", async () => {
    const password = z.string().refine(() => false, {
      error: ({ input }) => `Expected a digit first, got '${String(input)}'`,
    });

    const { envelope, written } = await given(protect(password), VALUE);

    expect(envelope).toMatchObject({
      error: {
        code: "INVALID_INPUT",
        issues: [
          {
            path: ["password"],
            kind: "invalid",
            message: "--password-file: Expected a digit first, got '***'",
          },
        ],
      },
    });
    expect(written).not.toContain(VALUE);
  });

  test("has it replaced when the schema trimmed it first, and when it came as a number", async () => {
    const trimmed = z
      .string()
      .trim()
      .refine(() => false, { error: ({ input }) => `Refused '${String(input)}'` });
    const text = z.string({ error: ({ input }) => `Refused '${String(input)}'` });

    const padded = await given(protect(trimmed), `  ${VALUE} \n`);
    const numeric = await given(protect(text), 90210);

    expect(padded.written).toContain("Refused '***'");
    expect(padded.written).not.toContain(VALUE);
    expect(numeric.written).toContain("Refused '***'");
    expect(numeric.written).not.toContain("90210");
  });

  test("has it left out of the path of its issue", async () => {
    const password = z.string().superRefine((value, ctx) => {
      ctx.addIssue({ code: "custom", path: [value], message: "Refused" });
    });

    const { envelope, written } = await given(protect(password), VALUE);

    expect(envelope).toMatchObject({
      error: {
        issues: [{ path: ["password"], kind: "invalid", message: "--password-file: Refused" }],
      },
    });
    expect(written).not.toContain(VALUE);
  });

  test("has it replaced when the handler refuses the input, whatever field it names", async () => {
    const command = protect(z.string(), () =>
      fail("INVALID_INPUT", {
        issues: [{ path: ["page"], message: `The page already has the password ${VALUE}` }],
      }),
    );

    const { envelope, written } = await given(command, VALUE);

    expect(envelope).toMatchObject({
      error: { issues: [{ message: "--page: The page already has the password ***" }] },
    });
    expect(written).not.toContain(VALUE);
  });
});

describe("an error with the secret, under --debug", () => {
  test("is printed without it when a check of the app throws", async () => {
    const password = z.string().refine((value) => {
      throw new Error(`Cannot check ${value}`);
    });

    const { envelope, written } = await given(protect(password), VALUE, ["--debug"]);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_started" } });
    expect(written).toContain("Error: Cannot check ***\n    at ");
    expect(written).not.toContain(VALUE);
  });

  test("is printed without it when the Settings step throws", async () => {
    const region = z.string().transform((value): string => {
      throw new Error(`No region ${value}`);
    });
    const cli = { ...cliWith(protect(z.string())), settings: { region } };
    const client = testCli(cli, { env: { FIXTURE_REGION: VALUE } });

    const { envelope, stdout, stderr } = await client.run(
      ["cmd", "--password-file", "-", "--debug"],
      { stdin: VALUE },
    );

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_started" } });
    expect(stderr).toContain("Error: No region ***\n    at ");
    expect(stdout + stderr).not.toContain(VALUE);
  });

  test("is printed without it in its message, its properties and its cause", async () => {
    const command = protect(z.string(), ({ input }) => {
      const body = JSON.stringify(input);
      const cause = new Error(`Refused ${String(input["password"])}`);
      throw Object.assign(new Error(`Cannot send ${body}`, { cause }), { body, input });
    });

    const { envelope, written } = await given(command, VALUE, ["--debug"]);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "unknown" } });
    expect(written).toContain('Error: Cannot send {"password":"***"}\n    at ');
    expect(written).toContain("[cause]: Error: Refused ***");
    expect(written).toContain("input: { password: '***' }");
    expect(written).not.toContain(VALUE);
  });

  test("is printed without any line of one that has several, however it is escaped", async () => {
    const command = protect(z.string(), ({ input }) => {
      const body = JSON.stringify(input);
      const cause = new Error(`Refused\n${String(input["password"])}`);
      throw Object.assign(new Error(body, { cause }), { body, input });
    });

    const { written } = await given(command, PEM, ["--debug"]);

    expect(written).toContain("***");
    for (const line of PEM_LINES) expect(written).not.toContain(line);
  });

  test("is printed without what the schema turned it into", async () => {
    const password = z.string().transform((value) => `key-${value.toUpperCase()}`);
    const command = protect(password, ({ input }) => {
      throw new Error(`Refused ${String(input["password"])}`);
    });

    const { written } = await given(command, VALUE, ["--debug"]);

    expect(written).toContain("Error: Refused ***");
    expect(written).not.toContain(VALUE.toUpperCase());
  });
});

function dropped(problem: string) {
  return {
    error: { code: "CONFLICT", recovery: { strategy: expect.any(String) as unknown } },
    meta: { warnings: [{ code: "NEXT_FAILED", message: problem }] },
  };
}

describe("a suggested command", () => {
  const target = protect(z.string());
  const optional = commandOf(() => ({ done: true }), {
    input: { page: z.string().optional(), pin: z.string().nullable().optional() },
    cli: { secret: ["pin"] },
  });

  async function suggesting(path: string, input: Readonly<Record<string, unknown>>) {
    const command = protect(z.string(), () =>
      fail("CONFLICT", { command: suggestion(path, input) }),
    );
    const cli = {
      ...cliWith(command),
      commands: {
        cmd: async () => ({ input: command.input, default: command }),
        target: async () => ({ input: target.input, default: target }),
        optional: async () => ({ input: optional.input, default: optional }),
      },
    };
    const { envelope, stdout, stderr } = await testCli(cli).run(["cmd", "--password-file", "-"], {
      stdin: VALUE,
    });
    return { envelope, written: stdout + stderr };
  }

  test.each([
    ["with the value of a Secret field", "target", { password: VALUE }],
    ["with another value for a Secret field", "target", { password: "other" }],
    ["without a Secret field it requires", "target", { page: "home" }],
    ["with a value for a Secret field it does not require", "optional", { pin: "1234" }],
  ])("is dropped %s", async (_, path, input) => {
    const { envelope, written } = await suggesting(path, input);

    const field = path === "target" ? "password" : "pin";
    expect(envelope).toMatchObject(
      dropped(
        `Dropped the suggested command '${path}': it needs a value for '${field}', which cli.secret keeps off the command line`,
      ),
    );
    expect(envelope).not.toHaveProperty("error.recovery.command");
    expect(written).not.toContain(VALUE);
  });

  test("is dropped when another field holds the secret this Run was given", async () => {
    const { envelope, written } = await suggesting("optional", { page: `the ${VALUE} page` });

    expect(envelope).toMatchObject(
      dropped(
        "Dropped the suggested command 'optional': its input holds a secret this Run was given",
      ),
    );
    expect(written).not.toContain(VALUE);
  });

  test("is kept when it needs no secret", async () => {
    const { envelope } = await suggesting("optional", { page: "home", pin: null });

    expect(envelope).toMatchObject({
      error: {
        recovery: {
          argv: ["fixture", "optional", "--input", "-"],
          stdin: { page: "home", pin: null },
        },
      },
      meta: { warnings: [] },
    });
  });
});
