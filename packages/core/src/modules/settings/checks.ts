import type { Shape } from "../binding/binding.ts";
import type { FlagOf, KeyFaultOf, ScalarWire, Wire } from "../binding/checks.ts";
import type { ReservedFlag } from "../binding/reserved.ts";
import type { HoldsResource } from "../schema/resource.ts";
import type { OwnedKey } from "./settings.ts";

type KeyReason<K extends string> = K extends OwnedKey
  ? "would be read from a variable the framework owns"
  : [KeyFaultOf<K>] extends [never]
    ? FlagOf<K> extends ReservedFlag
      ? `has the name of --${FlagOf<K>}, a Reserved name`
      : never
    : KeyFaultOf<K> extends "leading-capital"
      ? "must not start with a capital"
      : "must not have two capitals in a row, '_' or '-'";

type IsScalar<S extends Shape, K extends keyof S> =
  true extends HoldsResource<S[K]>
    ? false
    : unknown extends Wire<S, K>
      ? false
      : [Wire<S, K>] extends [ScalarWire]
        ? true
        : false;

type Reason<S extends Shape, K extends keyof S & string> = string extends K
  ? never
  : [KeyReason<K>] extends [never]
    ? [IsScalar<S, K>] extends [true]
      ? never
      : "must be a string, a number or a boolean"
    : KeyReason<K>;

type Refused<S extends Shape> = {
  readonly [
    K in keyof S & string as [Reason<S, K>] extends [never] ? never : K
  ]: `Setting '${K}' ${Reason<S, K>}`;
};

/** Rejects a Setting that has no variable of its own, or takes no text, with the reason on its key. */
export type SettingsChecks<S extends Shape> = [S] extends [never]
  ? unknown
  : { readonly settings?: Refused<S> };
