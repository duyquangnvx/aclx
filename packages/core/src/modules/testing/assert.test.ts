import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { assertFail, assertOk, testCli } from "../../testing.ts";
import { cli } from "./tests/typed/cli.ts";

describe("assertOk", () => {
  test("passes a success Envelope", async () => {
    const result = await testCli(cli).run("echo", { title: "Fix" });

    expect(() => assertOk(result)).not.toThrow();
  });

  test("throws a plain Error naming the failure's code and message", async () => {
    const result = await testCli(cli).run("echo", { title: "missing" });

    expect(() => assertOk(result)).toThrow(
      new Error("Expected a success Envelope, got NOT_FOUND: The requested item does not exist"),
    );
  });

  test("throws when stdout holds text and no Envelope", async () => {
    const packageRoot = fileURLToPath(new URL("tests/typed", import.meta.url));
    const result = await testCli(cli, { packageRoot }).run(["--version"]);

    expect(() => assertOk(result)).toThrow(/^Expected a success Envelope, got no Envelope/v);
  });
});

describe("assertFail", () => {
  test("passes a failure with the expected code", async () => {
    const result = await testCli(cli).run("echo", { title: "missing" });

    expect(() => assertFail(result, "NOT_FOUND")).not.toThrow();
  });

  test("throws on a failure with another code", async () => {
    const result = await testCli(cli).run(["echo"]);

    expect(() => assertFail(result, "NOT_FOUND")).toThrow(
      new Error("Expected a NOT_FOUND failure, got INVALID_INPUT: Invalid input for echo"),
    );
  });

  test("throws on a success Envelope", async () => {
    const result = await testCli(cli).run("status");

    expect(() => assertFail(result, "INTERNAL")).toThrow(
      new Error("Expected an INTERNAL failure, got a success Envelope"),
    );
  });
});
