// oxlint-disable-next-line boundaries/dependencies
import { execFileSync } from "node:child_process";

export const branch: string = execFileSync("git", ["branch"], { encoding: "utf8" });
