// oxlint-disable-next-line eslint/no-restricted-imports
export { run } from "./index.js";
// oxlint-disable-next-line eslint/no-restricted-imports
export const load = (): Promise<unknown> => import("./index.js");
