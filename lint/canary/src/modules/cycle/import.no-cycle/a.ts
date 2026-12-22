// oxlint-disable-next-line import/no-cycle
import { b } from "./b.ts";
export const a = (): number => b() + 1;
