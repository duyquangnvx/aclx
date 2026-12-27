import { normalize } from "node:path/posix";

const DRIVE = /^(?:(?<letter>[a-z]):[\\/]|\/(?<mounted>[a-z])\/)(?<rest>.*)$/isu;

function unixPath(path: string): string {
  const { letter, mounted, rest = "" } = DRIVE.exec(path)?.groups ?? {};
  const drive = letter ?? mounted;
  return drive === undefined ? path : `/${drive.toLowerCase()}/${rest.replaceAll("\\", "/")}`;
}

/**
 * Whether `path` is `root` or something in it, once its `..` segments are followed. On Windows `C:\a`, `C:/a` and the
 * shell's `/c/a` are the same path.
 */
export function isUnder(path: string, root: string): boolean {
  const followed = normalize(unixPath(path));
  const directory = unixPath(root);
  return followed === directory || followed.startsWith(`${directory}/`);
}

/** Every way a transcript may spell this path. */
export function spellings(path: string): readonly string[] {
  const unix = unixPath(path);
  return [...new Set([path, path.replaceAll("\\", "/"), unix])];
}
