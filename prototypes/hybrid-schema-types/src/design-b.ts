// PROTOTYPE (issues#805), design B "zod-native": a resource type IS a Zod schema
// (wire string -> resolved source) carrying a phantom for the output direction. Types only.
import type { z } from 'zod'
import type { BinarySource, FileSource, ImageReference, ImageSource } from './resources.ts'

declare const outDir: unique symbol

type ResourceSchema<In, Src, Out> = z.ZodType<In, string> & {
  readonly [outDir]: { src: Src; out: Out }
}

export declare const t: {
  image(): ResourceSchema<ImageSource, BinarySource, ImageReference>
  file(): ResourceSchema<FileSource, BinarySource, { path: string }>
}

type Shape = Record<string, z.ZodType>

// Input side needs nothing: Zod's own z.output sees through nesting.
export type InShape<S extends Shape> = z.output<z.ZodObject<S>>

// Output side must walk Zod's wrappers by hand to find resource leaves.
type Src<F> =
  F extends { readonly [outDir]: { src: infer S } } ? S
  : F extends z.ZodOptional<infer G> ? Src<G> | undefined
  : F extends z.ZodNullable<infer G> ? Src<G> | null
  : F extends z.ZodArray<infer G> ? Src<G>[]
  : F extends z.ZodObject<infer S> ? SrcShape<S>
  : F extends z.ZodType ? z.input<F>
  : never

type Simplify<T> = { [K in keyof T]: T[K] } & {}
type OptKeys<M> = { [K in keyof M]: undefined extends M[K] ? K : never }[keyof M]
type WithOptional<M> = Simplify<{ [K in Exclude<keyof M, OptKeys<M>>]: M[K] } & { [K in OptKeys<M>]?: M[K] }>
type SrcShape<S> = WithOptional<{ [K in keyof S]: Src<S[K]> }>

export interface Command<I extends Shape, O extends z.ZodType> {
  readonly input: I
  readonly output: O
}

export declare function defineCommand<const I extends Shape, const O extends z.ZodType>(def: {
  input: I
  output: O
  run(input: InShape<I>): Promise<NoInfer<Src<O>>>
}): Command<I, O>
