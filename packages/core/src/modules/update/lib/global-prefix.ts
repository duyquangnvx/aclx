import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const UUID = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/giv;
const HIDDEN_BY_NPM = "***";

function isSameFolder(a: string, b: string): boolean {
  const [one, other] = [a, b].map((path) =>
    statSync(path, { bigint: true, throwIfNoEntry: false }),
  );
  return one !== undefined && other !== undefined && one.dev === other.dev && one.ino === other.ino;
}

function asNpmFindsIt(root: string, npmRoot: string): string | null {
  if (npmRoot === root.replaceAll(UUID, HIDDEN_BY_NPM)) return root;
  return isSameFolder(npmRoot, root) ? npmRoot : null;
}

type Installed = {
  readonly packageRoot: string;
  readonly name: string;
  readonly npmRoot: string;
  readonly platform: NodeJS.Platform;
};

/** The prefix under which npm installed the package globally, with slashes on Windows as well, or null when the package at `packageRoot` is no such copy. `npmRoot` is what `npm root -g` printed, where npm hides each UUID. */
export function globalPrefix({ packageRoot, name, npmRoot, platform }: Installed): string | null {
  const parts = name.split("/");
  const root = resolve(packageRoot, ...parts.map(() => ".."));
  if (join(root, ...parts) !== packageRoot) return null;
  const globalRoot = asNpmFindsIt(root, npmRoot);
  if (globalRoot === null) return null;
  if (platform === "win32") return dirname(globalRoot).replaceAll("\\", "/");
  return dirname(dirname(globalRoot));
}
