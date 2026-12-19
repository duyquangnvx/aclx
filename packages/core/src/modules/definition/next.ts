import type { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import { type Suggestion, suggestion } from "../envelope/suggestion.ts";
import type { ModuleAt, RegisteredPath } from "./register.ts";

type RegisterMissing =
  "next() needs the CLI registered: declare module '@aclx/core' { interface Register { cli: typeof cli } }";

type InputMissing<P extends string> =
  `next('${P}') needs the module of '${P}' to export its input: export const input = { ... } and pass it to defineCommand`;

type NextPath = RegisteredPath<RegisterMissing>;

type NextArgs<P extends string> = [ModuleAt<P>] extends [never]
  ? readonly unknown[]
  : ModuleAt<P> extends { readonly input: infer S }
    ? Exclude<S, undefined> extends infer I extends Shape
      ? // oxlint-disable-next-line typescript/no-generated-empty-object-type -- The empty object is assignable exactly when no input field is required.
        Record<never, never> extends z.input<z.ZodObject<I>>
        ? readonly [input?: z.input<z.ZodObject<I>>]
        : readonly [input: z.input<z.ZodObject<I>>]
      : readonly [input: InputMissing<P>]
    : readonly [input: InputMissing<P>];

/**
 * Suggests the command to run after a failure, for `fail(code, { command: next(path, input) })`. The path is a
 * leaf Command path of the registered CLI and the input is typed through the target module's `input` export.
 * The framework renders it only on the failure path; a suggestion it cannot render is dropped with a warning.
 */
export function next<const P extends NextPath>(path: P, ...args: NextArgs<NoInfer<P>>): Suggestion;
export function next(path: string, ...args: readonly unknown[]): Suggestion {
  const [input = {}] = args;
  if (!isDocument(input)) {
    throw new TypeError(`next('${path}') expected its input as an object, got ${typeof input}`);
  }
  return suggestion(path, input);
}

function isDocument(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
