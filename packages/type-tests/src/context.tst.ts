import { defineCli } from "@aclx/core";
import { expect, test } from "tstyche";

const commands = {};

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
