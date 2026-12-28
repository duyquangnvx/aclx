import { z } from "zod";

import type { FileRef, WritableContent } from "../../workspace/workspace.ts";

declare const sides: unique symbol;

export const sourceBrand: unique symbol = Symbol("aclx.source");

/** Marks the value a Resource type resolves to, so that the output-side types can find Resource types inside a schema. */
export interface SourceBrand {
  readonly [sourceBrand]: true;
}

type Sourced<S> = S extends SourceBrand ? S : S & SourceBrand;

export interface InputUnsupported extends SourceBrand {
  readonly "aclx: this Resource type has no input side": never;
}

export interface OutputUnsupported {
  readonly "aclx: this Resource type has no output side": never;
}

/**
 * A schema for a file the framework resolves into a Source `S` before the handler (its wire value is a path or `-`),
 * or delivers from Content `C` as an Artifact whose reference `R` goes in `data`.
 * Only `.optional()`, `.nullable()`, `.describe()` and `.meta()` keep it a Resource type.
 */
export interface ResourceType<S, C, R> extends z.core.$ZodType<Sourced<S>, string> {
  readonly [sides]: { readonly source: S; readonly content: C; readonly reference: R };
  optional(): z.ZodOptional<this>;
  nullable(): z.ZodNullable<this>;
  describe(description: string): this;
  meta(data: z.core.GlobalMeta): this;
}

/** The source, content and reference types of a Resource type, `never` for any other schema. */
export type SidesOf<F> = F extends { readonly [sides]: infer X } ? X : never;

export type Resolution<S> =
  | { readonly ok: true; readonly source: S }
  | { readonly ok: false; readonly message: string };

/** A file the framework has checked can be read, or stdin; nothing is read until asked. `path` is absolute, `null` for stdin. */
export interface OpenedFile {
  readonly path: string | null;
  read(position: number, length: number): Promise<Uint8Array>;
  bytes(): Promise<Uint8Array<ArrayBuffer>>;
}

/** What `resolve` may read: `open(wire)` opens the path, resolved against the working directory, or stdin for `-`. */
export interface ResolveIo {
  open(wire: string): Promise<Resolution<OpenedFile>>;
}

type WriteOptions = { readonly mimeType: string; readonly name?: string | undefined };

/**
 * What `deliver` may do: read a File reference the handler returned, hand one on (`existing`, which copies it when the
 * caller chose `--output`), and write an Artifact, named after the field unless `name` is given.
 */
export interface DeliverIo {
  open(ref: FileRef): OpenedFile;
  existing(ref: FileRef, options?: { readonly mimeType?: string | undefined }): Promise<FileRef>;
  write(content: WritableContent, options: WriteOptions): Promise<FileRef>;
}

type InputSide<S> = {
  readonly wire: z.ZodType<string, string>;
  resolve(wire: string, io: ResolveIo): Promise<Resolution<S>>;
};

type OutputSide<C, R> = {
  accepts(value: unknown): value is C;
  deliver(content: C, io: DeliverIo): Promise<R>;
  readonly reference: z.ZodType<R>;
};

export type TypeDefinition<S, C, R> = {
  readonly name: string;
  readonly input?: InputSide<S>;
  readonly output?: OutputSide<C, R>;
};

export type DefinedType = {
  readonly name: string;
  readonly input?: {
    readonly wire: z.core.$ZodType;
    resolve(wire: string, io: ResolveIo): Promise<Resolution<unknown>>;
  };
  readonly output?: {
    deliver(content: unknown, io: DeliverIo): Promise<unknown>;
    readonly reference: z.core.$ZodType;
  };
};

const defined = new WeakMap<object, DefinedType>();

/** The Resource type behind a schema: `.describe()`, `.meta()` and `.refine()` copy a schema but keep its check function. */
export function resourceTypeOf(schema: z.core.$ZodType): DefinedType | undefined {
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 core schemas expose their definition only through `_zod`.
  return schema instanceof z.core.$ZodCustom ? defined.get(schema._zod.def.fn) : undefined;
}

function erase<S, C, R>({ name, input, output }: TypeDefinition<S, C, R>): DefinedType {
  return {
    name,
    ...(input === undefined ? {} : { input }),
    ...(output === undefined
      ? {}
      : {
          output: {
            reference: output.reference,
            deliver: async (content, io) => {
              if (!output.accepts(content)) {
                throw new TypeError(`The Resource type '${name}' does not accept this Content`);
              }
              return output.deliver(content, io);
            },
          },
        }),
  };
}

/** Defines a Resource type from its input side (`wire`, `resolve`) and its output side (`accepts`, `deliver`, `reference`); each side is optional. */
export function defineType<S = InputUnsupported, C = OutputUnsupported, R = never>(
  definition: TypeDefinition<S, C, R>,
): ResourceType<S, C, R> {
  const { output } = definition;
  const schema = z.custom((value) => output !== undefined && output.accepts(value));
  // oxlint-disable-next-line no-underscore-dangle -- Zod 4 core schemas expose their definition only through `_zod`.
  defined.set(schema._zod.def.fn, erase(definition));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The sides are type-only markers, and the input side's output type is produced by resolution, not by this schema's parse.
  return schema as unknown as ResourceType<S, C, R>;
}
