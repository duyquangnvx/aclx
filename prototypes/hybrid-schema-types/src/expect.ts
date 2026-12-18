// PROTOTYPE (issues#805): compile-time equality check.
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
export declare function expectType<T>(): <U>(value: U) => Equal<T, U> extends true ? void : { expected: T; got: U }
export type Expect<T extends true> = T
