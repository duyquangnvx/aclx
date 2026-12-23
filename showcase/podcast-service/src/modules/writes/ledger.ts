import { isDeepStrictEqual } from "node:util";

/** What a write was asked to set: two creations with equal content are the same intent. */
export type Content = Readonly<Record<string, string | number | boolean | null>>;

/** A write the service carried out: `token` names the account and `id` what was created or changed. */
export interface AppliedWrite<Name extends string> {
  readonly operation: Name;
  readonly token: string;
  readonly id: string;
  readonly content: Content;
}

export interface Ledger<Name extends string> {
  readonly recordCreation: (write: AppliedWrite<Name>) => void;
  readonly recordChange: (write: AppliedWrite<Name>) => void;
  readonly writes: () => readonly AppliedWrite<Name>[];
  readonly duplicates: () => readonly AppliedWrite<Name>[];
}

export function createLedger<Name extends string>(): Ledger<Name> {
  let writes: readonly AppliedWrite<Name>[] = [];
  let creations: readonly AppliedWrite<Name>[] = [];

  const repeats = (write: AppliedWrite<Name>, earlier: AppliedWrite<Name>): boolean =>
    earlier.operation === write.operation &&
    earlier.token === write.token &&
    isDeepStrictEqual(earlier.content, write.content);

  return {
    recordCreation: (write) => {
      writes = [...writes, write];
      creations = [...creations, write];
    },
    recordChange: (write) => {
      writes = [...writes, write];
    },
    writes: () => writes,
    duplicates: () =>
      creations.filter((write, index) =>
        creations.slice(0, index).some((earlier) => repeats(write, earlier)),
      ),
  };
}
