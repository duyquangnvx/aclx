import { join } from "node:path";

import { brokenReferences } from "./modules/package-docs/references.ts";
import { writeDocSamples } from "./modules/package-docs/samples.ts";

const TYPE_TESTS = join(import.meta.dirname, "..");
const REPO = join(TYPE_TESTS, "..", "..");
const CORE = join(REPO, "packages", "core");

await writeDocSamples(CORE, join(TYPE_TESTS, "doc-samples"), join(REPO, "tsconfig.base.json"));
const broken = await brokenReferences(CORE);
if (broken.length > 0) {
  throw new Error(`Expected the docs of @aclx/core to need nothing else:\n${broken.join("\n")}`);
}
