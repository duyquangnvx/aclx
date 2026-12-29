import { join } from "node:path";

import { expectBuilt } from "./built.ts";

export default async function coreIsBuilt(): Promise<void> {
  await expectBuilt(join(import.meta.dirname, "..", "..", "..", "..", "packages", "core"));
}
