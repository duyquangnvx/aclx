import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** A page of the package's docs; `name` is its path in the package. */
export interface Page {
  readonly name: string;
  readonly markdown: string;
}

const README = "README.md";
const DOCS = "docs";

async function pageAt(packageRoot: string, name: string): Promise<Page> {
  return { name, markdown: await readFile(join(packageRoot, name), "utf8") };
}

/** The README and the pages of `docs/`, as the package ships them. */
export async function pagesOf(
  packageRoot: string,
): Promise<{ readonly readme: Page; readonly docs: readonly Page[] }> {
  const names = (await readdir(join(packageRoot, DOCS))).toSorted();
  const [readme, ...docs] = await Promise.all([
    pageAt(packageRoot, README),
    ...names.map(async (name) => pageAt(packageRoot, `${DOCS}/${name}`)),
  ]);
  return { readme, docs };
}
