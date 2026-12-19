import { z } from 'zod';

declare const fileRefBrand: unique symbol;
export type FileRef = { readonly [fileRefBrand]: true; path: string; mediaType: string; size: number };

type Catalog = {
  NOT_FOUND: { resource: string; id: string };
  CONFLICT: { reason: string };
  INVALID_INPUT: { issues: { path: string; kind: string }[] };
  INTERNAL: {};
  OUTPUT_LIMIT_EXCEEDED: { size: number; limit: number; envelope: FileRef };
};
export type ErrorCode = keyof Catalog;
type DeclarableCode = Exclude<ErrorCode, 'INVALID_INPUT' | 'INTERNAL' | 'OUTPUT_LIMIT_EXCEEDED'>;
type FrameworkCode = 'INVALID_INPUT' | 'INTERNAL' | 'OUTPUT_LIMIT_EXCEEDED';

export interface Fail<C extends ErrorCode> { readonly __fail: C; details: Catalog[C] }
export interface NextCommand { readonly __next: true; argv: string[] }

export interface Register {}
type RegisteredCli = Register extends { cli: infer C } ? C : never;

type Shape = z.ZodRawShape;
export interface Command<I extends Shape, O extends z.ZodType, E extends DeclarableCode> {
  input: I; output: O; errors: readonly E[];
}
type Loader = () => Promise<{ default: unknown; input?: unknown }>;
export interface Group { commands: Record<string, Loader | Group> }
export interface Cli<G extends Group> { name: string; root: G }

export function defineCommand<I extends Shape, O extends z.ZodType, const E extends DeclarableCode = never>(def: {
  input: I; output: O; errors?: readonly E[];
  run: (args: { input: z.output<z.ZodObject<I>> }) => Promise<z.input<O> | Fail<NoInfer<E>>>;
}): Command<I, O, E> { return def as unknown as Command<I, O, E>; }
export function defineCli<const G extends Group>(def: { name: string; root: G }): Cli<G> { return def; }
export function fail<C extends DeclarableCode>(code: C, details: Catalog[C]): Fail<C> { return { __fail: code, details } as Fail<C>; }

type Leaves<G, P extends string = ''> = G extends Group
  ? { [K in keyof G['commands'] & string]:
        G['commands'][K] extends Loader
          ? [`${P}${K}`, Awaited<ReturnType<G['commands'][K]>>]
          : Leaves<G['commands'][K], `${P}${K} `> }[keyof G['commands'] & string]
  : never;
type LeafMap = RegisteredCli extends Cli<infer G> ? Leaves<G> : never;
export type CommandPath = LeafMap[0];
type ModuleOf<P extends CommandPath> = Extract<LeafMap, [P, unknown]>[1];

// next(): typed through the named `input` export only (ADR 0013).
type NextInput<P extends CommandPath> = ModuleOf<P> extends { input: infer I extends Shape } ? z.input<z.ZodObject<I>> : 'target must export input';
export function next<P extends CommandPath>(path: P, input: NoInfer<NextInput<P>>): NextCommand { return { __next: true, argv: [path, JSON.stringify(input)] }; }

// Test client: typed through `default` (the question this prototype answers).
type ResourceToRef<T> = T; // Resource mapping elided; FileRef already in output types here.
type CmdOf<P extends CommandPath> = ModuleOf<P> extends { default: Command<infer I, infer O, infer E> } ? { i: I; o: O; e: E } : never;
type Meta = { runId: string; warnings: string[] };
type FailureOf<C extends ErrorCode> = C extends ErrorCode ? { code: C; details: Catalog[C] } : never;
export type Envelope<P extends CommandPath> =
  | { ok: true; data: ResourceToRef<z.output<CmdOf<P>['o']>>; meta: Meta }
  | { ok: false; error: FailureOf<CmdOf<P>['e'] | FrameworkCode>; meta: Meta };
export interface RunResult<P extends CommandPath> { exitCode: number; stdout: string; stderr: string; envelope: Envelope<P> | null; artifacts: FileRef[] }
type InputArgs<P extends CommandPath> = CmdOf<P> extends { i: infer I extends Shape }
  ? {} extends z.input<z.ZodObject<I>> ? [input?: NoInfer<z.input<z.ZodObject<I>>>] : [input: NoInfer<z.input<z.ZodObject<I>>>]
  : never;
export interface TestClient {
  run<P extends CommandPath>(path: P, ...rest: InputArgs<P>): Promise<RunResult<P>>;
  run(argv: readonly string[]): Promise<{ exitCode: number; stdout: string; stderr: string; envelope: unknown; artifacts: FileRef[] }>;
}
export declare function testCli(cli: RegisteredCli): TestClient;
export function assertOk<E extends { ok: boolean }>(e: E | null): asserts e is Extract<E, { ok: true }> { if (!e?.ok) throw new Error('expected ok'); }

// ---- PROTOTYPE (ticket 838): can defineCli require `export const input`? ----
type ModOf<L> = L extends () => Promise<infer M> ? M : never;

// A: the requirement lives in the Loader constraint.
type LoaderA = () => Promise<{ input: Shape; default: unknown }>;
export interface GroupA { commands: Record<string, LoaderA | GroupA> }
export function defineCliA<const G extends GroupA>(def: { name: string; root: G }): Cli<G> { return def; }

// B: a separate check that names the offending Command paths.
type MissingInput<G, P extends string = ''> = G extends Group
  ? { [K in keyof G['commands'] & string]:
        G['commands'][K] extends Loader
          ? (ModOf<G['commands'][K]> extends { input: Shape } ? never : `${P}${K}`)
          : MissingInput<G['commands'][K], `${P}${K} `> }[keyof G['commands'] & string]
  : never;
type RequireInput<G> = [MissingInput<G>] extends [never] ? unknown
  : { 'every command must `export const input` and pass it to defineCommand; missing in': MissingInput<G> };
export function defineCliB<const G extends Group>(def: { name: string; root: G } & RequireInput<G>): Cli<G> { return def; }

// D: also tie `default.input` to `input` at type level (reaches `default`).
type BadPair<G, P extends string = ''> = G extends Group
  ? { [K in keyof G['commands'] & string]:
        G['commands'][K] extends Loader
          ? (ModOf<G['commands'][K]> extends { input: infer I extends Shape; default: Command<infer J, z.ZodType, DeclarableCode> }
              ? ([I] extends [J] ? ([J] extends [I] ? never : `${P}${K}`) : `${P}${K}`) : `${P}${K}`)
          : BadPair<G['commands'][K], `${P}${K} `> }[keyof G['commands'] & string]
  : never;
type RequirePair<G> = [BadPair<G>] extends [never] ? unknown : { 'input export must be the input passed to defineCommand in': BadPair<G> };
export function defineCliD<const G extends Group>(def: { name: string; root: G } & RequirePair<G>): Cli<G> { return def; }
