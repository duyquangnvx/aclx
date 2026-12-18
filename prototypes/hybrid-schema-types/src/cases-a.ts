// PROTOTYPE (issues#805): design A against the ticket's questions. `pnpm check` passing = every assertion held.
import { z } from 'zod'
import { defineCommand, t } from './design-a.ts'
import { type Equal, type Expect } from './expect.ts'
import { type BinarySource, type ImageSource, fakeImage, source } from './resources.ts'

// Q1: flat mix of a resource type and plain Zod; handler sees resolved sources.
defineCommand({
  input: { source: t.image(), width: z.number().int().positive(), height: z.number().int().positive() },
  output: t.image(),
  async run(input) {
    type _ = Expect<Equal<typeof input, { source: ImageSource; width: number; height: number }>>
    return input.source.bytes()
  },
})

// Q2: output is constrained to binary sources; a base64 string is a type error...
defineCommand({
  input: {},
  output: t.image(),
  // @ts-expect-error string is not a BinarySource
  async run() {
    return 'iVBORw0KGgoAAAANSUhEUg'
  },
})
// ...unless its encoding is declared where it is produced.
defineCommand({
  input: {},
  output: t.image(),
  async run() {
    return source.base64('iVBORw0KGgoAAAANSUhEUg')
  },
})

// Q3: inference survives t.object / t.array nesting and optionality.
defineCommand({
  input: {
    images: t.array(t.image()),
    metadata: t
      .object({ author: z.string(), cover: t.image().optional(), tags: z.array(z.string()) })
      .optional(),
    retries: z.number().default(3),
    when: z.string().transform((s) => new Date(s)),
  },
  output: t.object({ thumb: t.image(), width: z.number(), note: z.string().optional() }),
  async run(input) {
    type _ = Expect<
      Equal<
        typeof input,
        {
          images: ImageSource[]
          retries: number
          when: Date
          metadata?: { author: string; tags: string[]; cover?: ImageSource | undefined } | undefined
        }
      >
    >
    const thumb: BinarySource = await input.images[0]!.bytes()
    return { thumb, width: 128 }
  },
})

// Q3b: a nested output resource still rejects a plain string.
defineCommand({
  input: {},
  output: t.object({ thumb: t.image(), width: z.number() }),
  // @ts-expect-error thumb: string is not a BinarySource
  async run() {
    return { thumb: 'iVBOR', width: 1 }
  },
})

// A resource inside a plain z.object is flagged at the definition (it would otherwise type as unknown).
defineCommand({
  // @ts-expect-error MisplacedResource
  input: { meta: z.object({ cover: t.image() }) },
  output: z.void(),
  async run() {},
})

void fakeImage
