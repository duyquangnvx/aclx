// PROTOTYPE (issues#805), design A "tagged": resource types are framework values, not Zod.
// Zod schemas are leaves; t.object / t.array / .optional() nest mixed fields. Types only, no runtime.
import type { z } from 'zod'
import type { BinarySource, FileSource, ImageReference, ImageSource } from './resources.ts'

declare const tag: unique symbol

interface Resource<TIn, TSrc, TOut> {
  readonly [tag]: 'resource'
  readonly _types: { in: TIn; src: TSrc; out: TOut }
  optional(): Optional<Resource<TIn, TSrc, TOut>>
}
interface ObjectT<S extends Shape> {
  readonly [tag]: 'object'
  readonly shape: S
  optional(): Optional<this>
}
interface ArrayT<F extends Field> {
  readonly [tag]: 'array'
  readonly element: F
  optional(): Optional<this>
}
interface Optional<F extends Field> {
  readonly [tag]: 'optional'
  readonly inner: F
}

// A non-recursive constraint: a recursive one (or `any`) makes TS expand Src<constraint> forever.
type Field = z.ZodType | { readonly [tag]: string }
type Shape = Record<string, Field>

type Simplify<T> = { [K in keyof T]: T[K] } & {}

// What the handler receives for a field.
type In<F> =
  F extends Optional<infer G> ? In<G> | undefined
  : F extends ArrayT<infer G> ? In<G>[]
  : F extends ObjectT<infer S> ? InShape<S>
  : F extends Resource<infer I, unknown, unknown> ? I
  : F extends z.ZodType ? z.output<F>
  : never

// What the handler may return for a field.
type Src<F> =
  F extends Optional<infer G> ? Src<G> | undefined
  : F extends ArrayT<infer G> ? Src<G>[]
  : F extends ObjectT<infer S> ? SrcShape<S>
  : F extends Resource<unknown, infer S, unknown> ? S
  : F extends z.ZodType ? z.input<F>
  : never

type OptKeys<S, M> = { [K in keyof S]: undefined extends M[K & keyof M] ? K : never }[keyof S]
type WithOptional<S, M> = Simplify<
  { [K in Exclude<keyof S, OptKeys<S, M>>]: M[K & keyof M] } & { [K in OptKeys<S, M>]?: M[K & keyof M] }
>
export type InShape<S> = WithOptional<S, { [K in keyof S]: In<S[K]> }>
export type SrcShape<S> = WithOptional<S, { [K in keyof S]: Src<S[K]> }>

export declare const t: {
  image(): Resource<ImageSource, BinarySource, ImageReference>
  file(): Resource<FileSource, BinarySource, { path: string }>
  object<const S extends Shape>(shape: S): ObjectT<S>
  array<const F extends Field>(element: F): ArrayT<F>
}

export interface Command<I extends Shape, O extends Field> {
  readonly input: I
  readonly output: O
}

// z.object accepts any value in its shape, so a resource inside it would type as unknown;
// flag the field at the definition instead.
type HidesResource<F> =
  F extends Resource<unknown, unknown, unknown> ? true
  : F extends z.ZodOptional<infer G> | z.ZodNullable<infer G> | z.ZodArray<infer G> ? HidesResource<G>
  : F extends z.ZodObject & { readonly shape: infer S } ? true extends { [K in keyof S]: HidesResource<S[K]> }[keyof S] ? true : false
  : false
interface MisplacedResource {
  readonly 'acli: a resource type inside a Zod schema; nest it with t.object/t.array': never
}
type CheckShape<I> = { [K in keyof I]: I[K] extends z.ZodType ? (HidesResource<I[K]> extends true ? MisplacedResource : unknown) : unknown }

export declare function defineCommand<const I extends Shape, const O extends Field>(def: {
  input: I & CheckShape<I>
  output: O
  run(input: InShape<I>): Promise<NoInfer<Src<O>>>
}): Command<I, O>
