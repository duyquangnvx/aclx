import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { PACKAGE_ROOT } from "./start.ts";

/** The folder of a dependency as the package in the folder `dependent` finds it. */
export function folderOf(dependency: string, dependent: string): string {
  const { resolve } = createRequire(join(dependent, "package.json"));
  return dirname(resolve(`${dependency}/package.json`));
}

export const CORE: string = folderOf("@aclx/core", PACKAGE_ROOT);
