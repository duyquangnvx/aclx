// oxlint-disable-next-line boundaries/dependencies
import { createRequire } from "node:module";

export const load: unknown = createRequire(import.meta.url);
