import { defineCli, type Json } from "@aclx/core";
import { expect, test } from "tstyche";

const commands = {};

const read = (): Json => ({ region: "eu" });

test("the context extension returns JSON", () => {
  expect(defineCli).type.toBeCallableWith({
    name: "fixture",
    commands,
    context: () => ({ region: "eu", limits: [1, 2], nested: { on: true, off: null } }),
  });
});

test("a context extension returning a non-JSON value is a type error", () => {
  expect(defineCli).type.not.toBeCallableWith({
    name: "fixture",
    commands,
    context: () => ({ at: new Date() }),
  });
  expect(defineCli).type.not.toBeCallableWith({
    name: "fixture",
    commands,
    context: () => undefined,
  });
  expect(defineCli).type.not.toBeCallableWith({
    name: "fixture",
    commands,
    context: () => ({ run: () => 1 }),
  });
});

test("a context extension that returns 'environment' is a type error that says why", () => {
  expect(
    defineCli({
      name: "fixture",
      commands,
      context: () => ({ region: "eu", environment: { FIXTURE_URL: "The service" } }),
    }),
  ).type.toRaiseError("'environment' is a key of the CLI context that the framework fills in");
});

test("a context extension may return JSON of a type of its own", () => {
  const facts: { readonly region: string; readonly limits: readonly number[] } = {
    region: "eu",
    limits: [1],
  };
  const table: Readonly<Record<string, string>> = { region: "eu" };
  expect(defineCli).type.toBeCallableWith({ name: "fixture", commands, context: () => facts });
  expect(defineCli).type.toBeCallableWith({ name: "fixture", commands, context: read });
  expect(defineCli).type.toBeCallableWith({ name: "fixture", commands, context: () => table });
  expect(defineCli).type.toBeCallableWith({ name: "fixture", commands, context: () => "eu" });
});

test("the context extension is synchronous", () => {
  expect(defineCli).type.not.toBeCallableWith({
    name: "fixture",
    commands,
    context: async () => ({ region: "eu" }),
  });
});

test("a Shipped resource is a ./ path relative to the package root, or false", () => {
  expect(defineCli).type.toBeCallableWith({
    name: "fixture",
    commands,
    docs: "./guide",
    changelog: false,
  });
  expect(defineCli).type.not.toBeCallableWith({ name: "fixture", commands, docs: "guide" });
  expect(defineCli).type.not.toBeCallableWith({ name: "fixture", commands, changelog: true });
});
