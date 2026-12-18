// PROTOTYPE (issues#805): deliberate mistakes, to read the messages a developer would get (`pnpm errors`).
import { z } from 'zod'
import { defineCommand, t } from './design-b.ts'
const obj = z.object

// E1: returning base64 text for an image output.
defineCommand({ input: {}, output: t.image(), async run() { return 'iVBORw0KGgo' } })

// E2: a nested output resource given a string.
defineCommand({
  input: {},
  output: obj({ thumb: t.image(), width: z.number() }),
  async run() { return { thumb: 'iVBORw0KGgo', width: 1 } },
})

// E3: treating a resolved image input as a path string.
defineCommand({
  input: { source: t.image() },
  output: z.string(),
  async run(input) { return input.source.toUpperCase() },
})

// E4: forgetting a required output field.
defineCommand({
  input: {},
  output: obj({ thumb: t.image(), width: z.number() }),
  async run() { return { thumb: new Uint8Array() } },
})

// E5: a resource behind a wrapper the output walker does not support.
defineCommand({ input: {}, output: z.record(z.string(), t.image()), async run() { return { a: new Uint8Array() } } })
