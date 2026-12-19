// ---- shared fake framework (copied from prototypes/cli-requires-input-export) ----
import { z } from 'zod';

type Catalog = {
  NOT_FOUND: { resource: string; id: string };
  CONFLICT: { reason: string };
  INVALID_INPUT: { issues: { path: string; kind: string }[] };
  INTERNAL: {};
};
export type ErrorCode = keyof Catalog;
type DeclarableCode = Exclude<ErrorCode, 'INVALID_INPUT' | 'INTERNAL'>;
export interface Fail<C extends ErrorCode> { readonly __fail: C; details: Catalog[C] }
export interface NextCommand { readonly __next: true; argv: string[] }
export type Execution =
  | { effect: 'read' }
  | { effect: 'write' | 'destructive'; idempotency: 'natural' | 'keyed' | 'none'; confirm?: boolean };
export type Host = { env: Record<string, string | undefined> };

export interface Register {}
type RegisteredCli = Register extends { cli: infer C } ? C : never;

export type Shape = z.ZodRawShape;
export interface Command<I extends Shape, O extends z.ZodType, E extends DeclarableCode> {
  input: I; output: O; errors: readonly E[]; execution: Execution;
}
type Loader = () => Promise<{ default: unknown; input?: unknown }>;
export interface Group { commands: Record<string, Loader | Group> }

export function fail<C extends DeclarableCode>(code: C, details: Catalog[C]): Fail<C> { return { __fail: code, details } as Fail<C>; }

type Leaves<G, P extends string = ''> = G extends Group
  ? { [K in keyof G['commands'] & string]:
        G['commands'][K] extends Loader
          ? [`${P}${K}`, Awaited<ReturnType<G['commands'][K]>>]
          : Leaves<G['commands'][K], `${P}${K} `> }[keyof G['commands'] & string]
  : never;
type LeafMap = RegisteredCli extends { root: infer G } ? Leaves<G> : never;
export type CommandPath = LeafMap[0];
type ModuleOf<P extends CommandPath> = Extract<LeafMap, [P, unknown]>[1];
type NextInput<P extends CommandPath> = ModuleOf<P> extends { input: infer I extends Shape } ? z.input<z.ZodObject<I>> : 'target must export input';
export function next<P extends CommandPath>(path: P, input: NoInfer<NextInput<P>>): NextCommand { return { __next: true, argv: [path, JSON.stringify(input)] }; }

// defineCli's input-export check (ADR 0017, variant D of cli-requires-input-export), on the parameter only.
type ModOf<L> = L extends () => Promise<infer M> ? M : never;
type BadPair<G, P extends string = ''> = G extends Group
  ? { [K in keyof G['commands'] & string]:
        G['commands'][K] extends Loader
          ? (ModOf<G['commands'][K]> extends { input: infer I extends Shape; default: Command<infer J, z.ZodType, DeclarableCode> }
              ? ([I] extends [J] ? ([J] extends [I] ? never : `${P}${K}`) : `${P}${K}`) : `${P}${K}`)
          : BadPair<G['commands'][K], `${P}${K} `> }[keyof G['commands'] & string]
  : never;
export type RequirePair<G> = [BadPair<G>] extends [never] ? unknown : { 'input export must be the input passed to defineCommand in': BadPair<G> };
// Presence-only variant (variant B of cli-requires-input-export): reads only the `input` export, never `default`.
type MissingInput<G, P extends string = ''> = G extends Group
  ? { [K in keyof G['commands'] & string]:
        G['commands'][K] extends Loader
          ? (ModOf<G['commands'][K]> extends { input: Shape } ? never : `${P}${K}`)
          : MissingInput<G['commands'][K], `${P}${K} `> }[keyof G['commands'] & string]
  : never;
export type RequirePresence<G> = [MissingInput<G>] extends [never] ? unknown : { 'every command must `export const input`; missing in': MissingInput<G> };

// The handler definition, parameterised by the ctx type each mechanism computes.
export type CommandDef<I extends Shape, O extends z.ZodType, E extends DeclarableCode, X> = {
  input: I; output: O; errors?: readonly E[]; execution: Execution;
  run: (args: { input: z.output<z.ZodObject<I>>; ctx: X }) => Promise<z.input<O> | Fail<NoInfer<E>>>;
};
export type { DeclarableCode };
export type IsAny<T> = 0 extends 1 & T ? true : false;
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
// ---- end shared ----

// ---- Mechanism A: a context factory on defineCli; ctx looked up through Register['cli'] ----
type Factory = (host: Host) => unknown;
export interface Cli<G extends Group, F extends Factory> { name: string; root: G; context: F }
export function defineCli<const G extends Group, F extends Factory>(def: { name: string; root: G; context: F } & RequirePair<G>): Cli<G, F> { return def; }
type CtxA1 = Awaited<ReturnType<Register['cli']['context']>>;
type CtxA2 = RegisteredCli extends { context: (host: Host) => infer X } ? Awaited<X> : never;
type Ctx = CtxA1; // run.sh switches this line to CtxA2
export function defineCommand<I extends Shape, O extends z.ZodType, const E extends DeclarableCode = never>(def: CommandDef<I, O, E, Ctx>): Command<I, O, E> { return def as unknown as Command<I, O, E>; }

// ---- Test client typed through `default` via Register['cli'] (ADR 0014; copied from testing-client-types) ----
type CmdOf<P extends CommandPath> = ModuleOf<P> extends { default: Command<infer I, infer O, infer E> } ? { i: I; o: O; e: E } : never;
type Meta = { runId: string; warnings: string[] };
type FailureOf<C extends ErrorCode> = C extends ErrorCode ? { code: C; details: Catalog[C] } : never;
export type Envelope<P extends CommandPath> =
  | { ok: true; data: z.output<CmdOf<P>['o']>; meta: Meta }
  | { ok: false; error: FailureOf<CmdOf<P>['e'] | 'INVALID_INPUT' | 'INTERNAL'>; meta: Meta };
export interface RunResult<P extends CommandPath> { exitCode: number; envelope: Envelope<P> | null }
type InputArgs<P extends CommandPath> = CmdOf<P> extends { i: infer I extends Shape }
  ? {} extends z.input<z.ZodObject<I>> ? [input?: NoInfer<z.input<z.ZodObject<I>>>] : [input: NoInfer<z.input<z.ZodObject<I>>>]
  : never;
export interface TestClient { run<P extends CommandPath>(path: P, ...rest: InputArgs<P>): Promise<RunResult<P>> }
export declare function testCli(cli: RegisteredCli): TestClient;
export function assertOk<E extends { ok: boolean }>(e: E | null): asserts e is Extract<E, { ok: true }> { if (!e?.ok) throw new Error('expected ok'); }
