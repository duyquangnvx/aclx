import { z } from "zod";

import { fileIdentity } from "../workspace/file-identity.ts";
import { extensionOf } from "../workspace/media-types.ts";
import type { Destination, FileRef, WritableContent } from "../workspace/workspace.ts";
import { writable } from "./content.ts";
import { type DefinedType, type DeliverIo, resourceTypeOf } from "./lib/define-type.ts";
import { assertSafeName } from "./lib/names.ts";
import { openPath } from "./lib/open.ts";

type Path = readonly (string | number)[];

type Output = NonNullable<DefinedType["output"]>;

type Leaf = (content: unknown, path: Path, output: Output) => unknown;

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

const holdsResourceType = new WeakMap<z.core.$ZodType, boolean>();

function hasResourceType(schema: z.core.$ZodType): boolean {
  const known = holdsResourceType.get(schema);
  if (known !== undefined) return known;
  const found =
    resourceTypeOf(schema) !== undefined ||
    (schema instanceof z.ZodOptional && hasResourceType(schema.unwrap())) ||
    (schema instanceof z.ZodNullable && hasResourceType(schema.unwrap())) ||
    (schema instanceof z.ZodArray && hasResourceType(schema.element)) ||
    (schema instanceof z.ZodObject && Object.values(schema.shape).some(hasResourceType)) ||
    (schema instanceof z.ZodUnion && schema.options.some(hasResourceType));
  holdsResourceType.set(schema, found);
  return found;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function walk(schema: z.core.$ZodType, value: unknown, path: Path, leaf: Leaf): unknown {
  if (!hasResourceType(schema)) return value;
  const type = resourceTypeOf(schema);
  if (type !== undefined) {
    if (type.output === undefined) {
      throw new TypeError(`The Resource type '${type.name}' has no output side`);
    }
    return leaf(value, path, type.output);
  }
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return value === undefined || value === null ? value : walk(schema.unwrap(), value, path, leaf);
  }
  if (schema instanceof z.ZodArray && Array.isArray(value)) {
    return value.map((item: unknown, index) => walk(schema.element, item, [...path, index], leaf));
  }
  if (schema instanceof z.ZodObject && isRecord(value)) {
    const shape: Readonly<Record<string, z.core.$ZodType | undefined>> = schema.shape;
    return Object.fromEntries(
      Object.entries(value).map(([key, field]) => {
        const fieldSchema = shape[key];
        return [
          key,
          fieldSchema === undefined ? field : walk(fieldSchema, field, [...path, key], leaf),
        ];
      }),
    );
  }
  if (schema instanceof z.ZodUnion) {
    const options: readonly z.core.$ZodType[] = schema.options;
    const option = options.find((candidate) => z.safeParse(candidate, value).success);
    return option === undefined ? value : walk(option, value, path, leaf);
  }
  return value;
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

type Pending = { readonly content: unknown; readonly path: Path; readonly output: Output };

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
  leaves: readonly Pending[],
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
    leaves.map(async ({ content, path, output }, leaf) => {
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

/**
 * Writes the Content in a parsed output as Artifacts and returns the output with references in its place.
 * Every Resource type's `deliver` runs at once and writes wait until each unfinished one is waiting on a write,
 * so a bad or duplicate name, or a `deliver` that throws, fails before anything staged is written.
 */
export async function deliverContent(
  schema: z.core.$ZodType,
  value: unknown,
  options: DeliveryOptions,
): Promise<Delivery> {
  const leaves: Pending[] = [];
  try {
    walk(schema, value, [], (content, path, output) => {
      leaves.push({ content, path, output });
      return content;
    });
  } catch (cause) {
    return { ok: false, failure: "content_failed", cause };
  }
  const delivered = await deliverAll(leaves, options);
  if (!delivered.ok) return delivered;
  let index = 0;
  const { references, artifacts } = delivered;
  const data = walk(schema, value, [], () => references[index++]);
  return { ok: true, data, artifacts };
}
