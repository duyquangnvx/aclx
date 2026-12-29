import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

const PackageJson = z.object({
  publishConfig: z.object({ registry: z.url({ protocol: /^https?$/u }).optional() }).optional(),
});

/** The registry to which `publishConfig` in the `package.json` at the package root publishes, or null when it names none. Throws on a missing or broken file, and on a registry that is no HTTP address. */
export function readPublishRegistry(packageRoot: string): string | null {
  const path = join(packageRoot, "package.json");
  const parsed = PackageJson.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (parsed.success) return parsed.data.publishConfig?.registry ?? null;
  throw new Error(`Expected an HTTP address as publishConfig.registry in ${path}`, {
    cause: parsed.error,
  });
}
