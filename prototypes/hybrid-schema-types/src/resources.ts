// PROTOTYPE (issues#805): runtime values the two designs share. Not production code.

export interface ImageSource {
  readonly kind: 'image'
  readonly mime: string
  bytes(): Promise<Uint8Array>
}

declare const base64Brand: unique symbol
export interface Base64Source {
  readonly [base64Brand]: true
  readonly data: string
}

export type BinarySource =
  | Uint8Array
  | ReadableStream<Uint8Array>
  | { readonly path: string }
  | Base64Source

export interface ImageReference {
  readonly kind: 'image'
  readonly path: string
  readonly mime: string
  readonly bytes: number
}

export interface FileSource {
  readonly kind: 'file'
  readonly path: string
  text(): Promise<string>
}

export const source = {
  base64: (data: string): Base64Source => ({ data }) as Base64Source,
}

export const fakeImage: ImageSource = {
  kind: 'image',
  mime: 'image/png',
  bytes: async () => new Uint8Array(),
}
