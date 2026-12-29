// oxlint-disable-next-line eslint/no-restricted-imports
import { writeSync } from "node:fs";

export const print = (line: string): number => writeSync(1, line);
