// oxlint-disable-next-line import/no-cycle
import { a } from "./a.ts";
export const b = (): number => a() - 1;
