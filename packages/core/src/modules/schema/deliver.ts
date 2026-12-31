import { z } from "zod";

import { fileIdentity } from "../workspace/file-identity.ts";
import { extensionOf } from "../workspace/media-types.ts";
import type { Destination, FileRef, WritableContent } from "../workspace/workspace.ts";
import { writable } from "./content.ts";
import type { DefinedType, DeliverIo } from "./lib/define-type.ts";
import { holdsResourceType } from "./lib/holds.ts";
import { type Marked, markersIn, type Path, type Place } from "./lib/markers.ts";
import { assertSafeName } from "./lib/names.ts";
import { openPath } from "./lib/open.ts";
import { substitute } from "./lib/substitute.ts";

type Output = NonNullable<DefinedType["output"]>;

export type Delivery =
  | { readonly ok: true; readonly data: unknown; readonly artifacts: readonly FileRef[] }
  | { readonly ok: false; readonly failure: "content_failed"; readonly cause: unknown }
  | {
      readonly ok: false;
      readonly failure: "write_failed";
      readonly name: string;
      readonly cause: unknown;
      readonly artifacts: readonly FileRef[];
    };

export type DeliveryOptions = {
  readonly destination: Destination;
  readonly fallbackName: string;
  readonly references: "keep" | "copy";
};

class Undelivered {
  readonly content: unknown;
  readonly output: Output;

  constructor(content: unknown, output: Output) {
    this.content = content;
    this.output = output;
  }
}

class Aborted extends Error {}

type Staged = {
  readonly leaf: number;
  readonly name: string;
  readonly mimeType: string;
  readonly content: WritableContent;
  readonly resolve: (ref: FileRef) => void;
  readonly reject: (error: unknown) => void;
};

type Failed = Exclude<Delivery, { readonly ok: true }>;

function defaultName(path: Path, mimeType: string, fallbackName: string): string {
  const base = path.length === 0 ? fallbackName : path.join("-");
  const extension = extensionOf(mimeType);
  return extension === null ? base : `${base}.${extension}`;
}

function sameArtifact(taken: string, chosen: string): Error {
  return new Error(
    taken === chosen
      ? `Two outputs name the same Artifact '${chosen}'; give each a distinct name`
      : `Two outputs name Artifacts '${taken}' and '${chosen}', which some systems take for the same file; give each a distinct name`,
  );
}

async function deliverAll(
  leaves: readonly Place<Undelivered>[],
  options: DeliveryOptions,
): Promise<
  | {
      readonly ok: true;
      readonly references: readonly unknown[];
      readonly artifacts: readonly FileRef[];
    }
  | Failed
> {
  const names = new Map<string, string>();
  const staged: Staged[] = [];
  const waiting = new Set<number>();
  const artifacts: FileRef[] = [];
  let unsettled = leaves.length;
  let failure: Failed | undefined;
  let flushing = false;

  const abort = (next: Failed): void => {
    failure ??= next;
    for (const job of staged.splice(0)) job.reject(new Aborted());
    waiting.clear();
  };

  const flush = async (): Promise<void> => {
    const batch = staged.splice(0).toSorted((a, b) => a.leaf - b.leaf);
    waiting.clear();
    for (const job of batch) {
      if (failure !== undefined) {
        job.reject(new Aborted());
        continue;
      }
      const result = await options.destination
        .write(job.name, job.content, job.mimeType)
        .catch((cause: unknown) => ({ ok: false, failure: "content_failed", cause }) as const);
      if (result.ok) {
        artifacts.push(result.ref);
        job.resolve(result.ref);
        continue;
      }
      failure =
        result.failure === "content_failed"
          ? { ok: false, failure: "content_failed", cause: result.cause }
          : {
              ok: false,
              failure: "write_failed",
              name: job.name,
              cause: result.cause,
              artifacts: [...artifacts],
            };
      job.reject(new Aborted());
    }
  };

  const release = (): void => {
    if (flushing || staged.length === 0 || waiting.size < unsettled) return;
    flushing = true;
    void flush().finally(() => {
      flushing = false;
      release();
    });
  };

  const ioFor = (leaf: number, path: Path): DeliverIo => {
    const io: DeliverIo = {
      open: (ref) => openPath(ref.path),
      existing: async (ref, { mimeType } = {}) =>
        options.references === "keep"
          ? ref
          : io.write(writable(ref), { mimeType: mimeType ?? ref.mimeType }),
      write: async (content, { mimeType, name }) => {
        if (failure !== undefined) throw new Aborted();
        const chosen = name ?? defaultName(path, mimeType, options.fallbackName);
        assertSafeName(
          chosen,
          path.length === 0 ? "The output" : `The output field '${path.join(".")}'`,
        );
        const identity = fileIdentity(chosen);
        const taken = names.get(identity);
        if (taken !== undefined) throw sameArtifact(taken, chosen);
        names.set(identity, chosen);
        return new Promise<FileRef>((resolve, reject) => {
          staged.push({ leaf, name: chosen, mimeType, content, resolve, reject });
          waiting.add(leaf);
          release();
        });
      },
    };
    return io;
  };

  const settled = await Promise.allSettled(
    leaves.map(async ({ path, marker: { content, output } }, leaf) => {
      try {
        const reference = await output.deliver(content, ioFor(leaf, path));
        const checked = z.safeParse(output.reference, reference);
        if (!checked.success) throw checked.error;
        return checked.data;
      } catch (error) {
        if (!(error instanceof Aborted))
          abort({ ok: false, failure: "content_failed", cause: error });
        throw error;
      } finally {
        unsettled -= 1;
        release();
      }
    }),
  );
  if (failure !== undefined) return failure;
  const references = settled.map((result) => (result.status === "fulfilled" ? result.value : null));
  return { ok: true, references, artifacts };
}

function undeliveredOf(schema: z.core.$ZodType): z.core.$ZodType {
  return substitute(schema, {
    stand: ({ output }, from) =>
      output === undefined
        ? from
        : z.pipe(
            from,
            z.transform((content: unknown) => new Undelivered(content, output)),
          ),
  });
}

class ParsedOutput {
  readonly #data: unknown;
  readonly #undelivered: Marked<Undelivered> | null;

  constructor(data: unknown, undelivered: Marked<Undelivered> | null) {
    this.#data = data;
    this.#undelivered = undelivered;
  }

  /** The Content of an output that is one Resource type, or the data of any other. */
  whole(): unknown {
    return this.#data instanceof Undelivered ? this.#data.content : this.#data;
  }

  /**
   * Writes the Content as Artifacts and gives the output with references in its place.
   * Every Resource type's `deliver` runs at once and writes wait until each unfinished one is waiting on a write,
   * so a bad or duplicate name, or a `deliver` that throws, fails before anything staged is written.
   */
  async deliver(options: DeliveryOptions): Promise<Delivery> {
    if (this.#undelivered === null) return { ok: true, data: this.#data, artifacts: [] };
    const { places, filled } = this.#undelivered;
    const delivered = await deliverAll(places, options);
    if (!delivered.ok) return delivered;
    const { references, artifacts } = delivered;
    const byMarker = new Map(places.map(({ marker }, index) => [marker, references[index]]));
    return { ok: true, data: filled(this.#data, byMarker), artifacts };
  }
}

export type { ParsedOutput };

/** Parses what a handler returned with its output schema, once. Throws when it does not match, and whatever the schema's own code throws. */
export function parseOutput(schema: z.core.$ZodType, returned: unknown): ParsedOutput {
  if (!holdsResourceType(schema)) return new ParsedOutput(z.parse(schema, returned), null);
  const data = z.parse(undeliveredOf(schema), returned);
  return new ParsedOutput(data, markersIn(data, Undelivered));
}
