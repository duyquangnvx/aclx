import { normalize } from "node:path/posix";

/** Whether `path` is `root` or something in it, once its `..` segments are followed. */
export function isUnder(path: string, root: string): boolean {
  const followed = normalize(path);
  return followed === root || followed.startsWith(`${root}/`);
}
