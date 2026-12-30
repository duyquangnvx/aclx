import { describe, expectTypeOf, test } from "vitest";

import type { catalogError, ErrorCode, Outcome, RecoveryStrategy, Standing } from "./catalog.ts";

type StrategyFor<C extends Exclude<ErrorCode, "INVALID_INPUT">> = Parameters<
  typeof catalogError<C>
>[1]["strategy"];

describe("the type of catalogError", () => {
  test("takes an outcome that changed nothing by itself", () => {
    expectTypeOf<{ outcome: "not_started" | "not_applied" }>().toExtend<Standing>();
  });

  test("needs the Idempotency and the key once something may have changed", () => {
    expectTypeOf<{ outcome: "applied" }>().not.toExtend<Standing>();
    expectTypeOf<{ outcome: "unknown"; execution: undefined }>().not.toExtend<Standing>();
    expectTypeOf<{ outcome: Outcome }>().not.toExtend<Standing>();
  });

  test("takes a strategy only with a code that an app can declare", () => {
    expectTypeOf<StrategyFor<"CONFLICT">>().toEqualTypeOf<RecoveryStrategy | undefined>();
    expectTypeOf<StrategyFor<"INTERNAL">>().toEqualTypeOf<undefined>();
    expectTypeOf<StrategyFor<"CONFLICT" | "INTERNAL">>().toEqualTypeOf<undefined>();
  });
});
