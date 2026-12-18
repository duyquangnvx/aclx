// PROTOTYPE (issues#805): design B against the same questions. `pnpm check` passing = every assertion held.
import { z } from 'zod'
import { defineCommand, t } from './design-b.ts'
import { type Equal, type Expect } from './expect.ts'
import { type BinarySource, type ImageSource, source } from './resources.ts'

// Q1: flat mix.
defineCommand({
  input: { source: t.image(), width: z.number().int().positive(), height: z.number().int().positive() },
  output: t.image(),
  async run(input) {
    type _ = Expect<Equal<typeof input, { source: ImageSource; width: number; height: number }>>
    return input.source.bytes()
  },
})

// Q2: base64 string rejected, declared base64 accepted.
defineCommand({
  input: {},
  output: t.image(),
  // @ts-expect-error string is not a BinarySource
  async run() {
    return 'iVBORw0KGgoAAAANSUhEUg'
  },
})
defineCommand({
  input: {},
  output: t.image(),
  async run() {
    return source.base64('iVBORw0KGgoAAAANSUhEUg')
  },
})

// Q3: nesting uses plain z.object / z.array; t.image() is just another Zod schema.
defineCommand({
  input: {
    images: z.array(t.image()),
    metadata: z
      .object({ author: z.string(), cover: t.image().optional(), tags: z.array(z.string()) })
      .optional(),
    retries: z.number().default(3),
    when: z.string().transform((s) => new Date(s)),
  },
  output: z.object({ thumb: t.image(), width: z.number(), note: z.string().optional() }),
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

defineCommand({
  input: {},
  output: z.object({ thumb: t.image(), width: z.number() }),
  // @ts-expect-error thumb: string is not a BinarySource
  async run() {
    return { thumb: 'iVBOR', width: 1 }
  },
})

// Zod methods that return `this` keep the resource marker...
defineCommand({
  input: {},
  output: t.image().describe('the generated image'),
  // @ts-expect-error still rejects a string after .describe()
  async run() {
    return 'iVBOR'
  },
})

// z.union is walked: null is allowed, a string still is not.
defineCommand({
  input: {},
  output: z.union([t.image(), z.null()]),
  async run() {
    return null
  },
})
defineCommand({
  input: {},
  output: z.union([t.image(), z.null()]),
  // @ts-expect-error string is not a BinarySource inside a union
  async run() {
    return 'iVBOR'
  },
})

// Wrappers Src<> does not walk (record, lazy, pipe, ...) fail closed instead of reopening the base64 hole.
defineCommand({
  input: {},
  output: z.record(z.string(), t.image()),
  // @ts-expect-error UnsupportedOutput, not the wire string
  async run() {
    return { a: 'iVBOR' }
  },
})
// Plain Zod wrappers without resources are unaffected.
defineCommand({
  input: {},
  output: z.record(z.string(), z.number()),
  async run() {
    return { a: 1 }
  },
})
