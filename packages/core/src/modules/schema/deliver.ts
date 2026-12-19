import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { ReadableStream } from "node:stream/web";

import { z } from "zod";

import { extensionOf, OCTET_STREAM } from "../workspace/media-types.ts";
import type { Destination, FileRef, WritableContent } from "../workspace/workspace.ts";
import { type FileContent, isFileRef, PreparedContent } from "./content.ts";
import { assertSafeName } from "./lib/names.ts";
import { resourceTypeOf, type ResourceTypeSpec } from "./resource.ts";

type Path = readonly (string | number)[];

type Leaf = (content: FileContent, path: Path, spec: ResourceTypeSpec) => unknown;

type Job = { readonly name: string; readonly mimeType: string; readonly content: WritableContent };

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
  const spec = resourceTypeOf(schema);
  if (spec !== undefined) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The output parse already checked the value with the Resource type's own schema.
    return leaf(value as FileContent, path, spec);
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

function nameOf(
  content: FileContent,
  path: Path,
  spec: ResourceTypeSpec,
  options: DeliveryOptions,
  mimeType: string,
): string {
  if (content instanceof PreparedContent && content.name !== undefined) return content.name;
  if (spec.name !== undefined) return spec.name;
  const base = path.length === 0 ? options.fallbackName : path.join("-");
  const extension = extensionOf(mimeType);
  const name = extension === null ? base : `${base}.${extension}`;
  assertSafeName(name, `The output field '${path.join(".")}'`);
  return name;
}

/** The bytes of one Content value, a File reference's read from its file. */
export function writable(content: FileContent): WritableContent {
  if (isFileRef(content)) return createReadStream(content.path);
  if (content instanceof PreparedContent) return content.bytes;
  if (content instanceof ReadableStream) return Readable.fromWeb(content);
  return content;
}

function plan(
  schema: z.core.$ZodType,
  value: unknown,
  options: DeliveryOptions,
): readonly (Job | null)[] {
  const jobs: (Job | null)[] = [];
  const names = new Set<string>();
  walk(schema, value, [], (content, path, spec) => {
    const reference = isFileRef(content);
    if (reference && options.references === "keep") {
      jobs.push(null);
      return content;
    }
    const declared = content instanceof PreparedContent || reference ? content.mimeType : undefined;
    const mimeType = spec.mimeType ?? declared ?? OCTET_STREAM;
    const name = nameOf(content, path, spec, options, mimeType);
    if (names.has(name)) {
      throw new Error(`Two outputs name the same Artifact '${name}'; give each a distinct name`);
    }
    names.add(name);
    jobs.push({ name, mimeType, content: writable(content) });
    return content;
  });
  return jobs;
}

/** Writes the Content in a parsed output as Artifacts and returns the output with File references in its place. */
export async function deliverContent(
  schema: z.core.$ZodType,
  value: unknown,
  options: DeliveryOptions,
): Promise<Delivery> {
  let jobs: readonly (Job | null)[];
  try {
    jobs = plan(schema, value, options);
  } catch (cause) {
    return { ok: false, failure: "content_failed", cause };
  }
  const written: (FileRef | null)[] = [];
  const artifacts: FileRef[] = [];
  try {
    for (const job of jobs) {
      if (job === null) {
        written.push(null);
        continue;
      }
      const result = await options.destination.write(job.name, job.content, job.mimeType);
      if (!result.ok) {
        return result.failure === "content_failed"
          ? { ok: false, failure: "content_failed", cause: result.cause }
          : { ok: false, failure: "write_failed", name: job.name, cause: result.cause, artifacts };
      }
      written.push(result.ref);
      artifacts.push(result.ref);
    }
  } finally {
    await options.destination.removeTemporary();
  }
  let index = 0;
  const data = walk(schema, value, [], (content) => written[index++] ?? content);
  return { ok: true, data, artifacts };
}
