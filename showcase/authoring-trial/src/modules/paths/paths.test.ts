import { expect, test } from "vitest";

import { isUnder } from "./paths.ts";

const ROOT = String.raw`C:\Users\ana\Temp\work-1a2b`;

test.each([
  String.raw`C:\Users\ana\Temp\work-1a2b\airwave\src`,
  "C:/Users/ana/Temp/work-1a2b/airwave",
  "/c/Users/ana/Temp/work-1a2b/airwave",
  String.raw`c:\Users\ana\Temp\work-1a2b\airwave\..\tmp`,
])("%s is in the directory on Windows", (path) => {
  expect(isUnder(path, ROOT)).toBe(true);
});

test.each([
  String.raw`C:\Users\ana\Temp\work-1a2bX\src`,
  "/c/Users/ana/Temp/work-1a2b/../notes.md",
  "/d/Users/ana/Temp/work-1a2b/airwave",
])("%s is not in the directory on Windows", (path) => {
  expect(isUnder(path, ROOT)).toBe(false);
});
