import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";
import { hostClock } from "./host-clock.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const errors = [{ messageId: "readsClock" }];

ruleTester.run("host-clock", hostClock, {
  valid: [
    "const at = new Date(host.now()).toISOString();",
    "const time = Date.parse(text);",
    "function age(Date: new () => object) { return new Date(); }",
    "class Date {} const own = new Date();",
  ],
  invalid: [
    { code: "const at = new Date();", errors },
    { code: "const at = new Date;", errors },
    { code: "const text = Date();", errors },
    { code: "const read = () => new Date().getTime();", errors },
  ],
});
