import type { Register } from "@aclx/core";
import { expect, test } from "tstyche";

declare module "@aclx/core" {
  interface Register {
    probe: true;
  }
}

test("an app augments Register through the package's exports", () => {
  expect<Register["probe"]>().type.toBe<true>();
});
