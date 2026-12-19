import type { CommandLoader } from "../definition/define.ts";

export const GROUP: unique symbol = Symbol("aclx.group");

/** A named set of commands with its own description, made by `defineGroup`; a plain object is not one. */
export interface Group<C extends Commands = Commands> {
  readonly [GROUP]: true;
  readonly description: string;
  readonly commands: C;
}

export type Commands = { readonly [name: string]: CommandLoader | Group };

export function isGroup(node: unknown): node is Group {
  return typeof node === "object" && node !== null && Object.hasOwn(node, GROUP);
}
