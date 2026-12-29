import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

import { z } from "zod";

import { inShell } from "./shell.ts";

const manifestSchema = z.looseObject({ name: z.string(), version: z.string() });

export type Tarball = {
  readonly manifest: z.infer<typeof manifestSchema>;
  readonly bytes: Uint8Array<ArrayBuffer>;
};

/** Packs the package in `folder` with the files that it publishes, into a new folder in `into`, without running its scripts. */
export async function packed(folder: string, into: string): Promise<Tarball> {
  const destination = await mkdtemp(join(into, "packed-"));
  await inShell(
    `pnpm --config.ignore-scripts=true pack --pack-destination "${destination}"`,
    folder,
  );
  const [file] = await readdir(destination);
  if (file === undefined) throw new Error(`Expected pnpm to pack ${folder}`);
  const manifest: unknown = JSON.parse(await readFile(join(folder, "package.json"), "utf8"));
  const bytes = new Uint8Array(await readFile(join(destination, file)));
  return { manifest: manifestSchema.parse(manifest), bytes };
}

/** `asked` has the path of each request so far, in the order in which they came. */
export type Registry = {
  readonly url: string;
  readonly asked: readonly string[];
  readonly stop: () => Promise<void>;
};

/** Starts a registry on this machine that holds these tarballs and knows no other package. The last one of a name is its latest version. One that is `private` answers every request with a 401. */
export async function startRegistry(
  tarballs: readonly Tarball[],
  access: "public" | "private" = "public",
): Promise<Registry> {
  let url = "";
  const asked: string[] = [];
  const versionOf = ({ manifest, bytes }: Tarball, index: number) => ({
    ...manifest,
    dist: {
      tarball: `${url}tarballs/${String(index)}.tgz`,
      integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
    },
  });
  const documentOf = (name: string): string | null => {
    const versions = tarballs.flatMap((tarball, index) =>
      tarball.manifest.name === name ? [versionOf(tarball, index)] : [],
    );
    const latest = versions.at(-1);
    if (latest === undefined) return null;
    return JSON.stringify({
      name,
      "dist-tags": { latest: latest.version },
      versions: Object.fromEntries(versions.map((version) => [version.version, version])),
    });
  };
  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url ?? "").slice(1);
    asked.push(path);
    if (access === "private") {
      response.statusCode = 401;
      response.end(JSON.stringify({ error: "Sign in first" }));
      return;
    }
    const index = /^tarballs\/(?<index>\d+)\.tgz$/u.exec(path)?.groups?.["index"];
    const body = index === undefined ? documentOf(path) : tarballs[Number(index)]?.bytes;
    response.statusCode = body === null || body === undefined ? 404 : 200;
    response.end(body ?? JSON.stringify({ error: "Not found" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Expected a port");
  url = `http://127.0.0.1:${String(address.port)}/`;
  return {
    url,
    asked,
    stop: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}
