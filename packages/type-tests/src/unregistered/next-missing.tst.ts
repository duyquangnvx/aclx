import { next } from "@aclx/core";
import { expect, test } from "tstyche";

test("next() without a registered CLI is an error naming the declare module block", () => {
  expect(next("greet")).type.toRaiseError(
    "next() needs the CLI registered: declare module '@aclx/core' { interface Register { cli: typeof cli } }",
  );
});
