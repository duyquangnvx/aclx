export const GROUP: unique symbol = Symbol("aclx.group");

/** A named set of commands with its own description, made by `defineGroup`; a plain object is not one. */
export interface Group<C extends Commands = Commands> {
  readonly [GROUP]: true;
  readonly description: string;
  readonly commands: C;
}

/** A command module as its loader resolves it; `input` is typed `unknown` here so that the check of `defineCli` stays off the command tree. */
export type CommandLoader = () => Promise<{ readonly default: unknown; readonly input?: unknown }>;

export type Commands = { readonly [name: string]: CommandLoader | Group };

/** The Command path of `Name` under the group at `Prefix` ("" for the root). */
export type PathJoin<Prefix extends string, Name extends string> = Prefix extends ""
  ? Name
  : `${Prefix} ${Name}`;

export function isGroup(node: unknown): node is Group {
  return typeof node === "object" && node !== null && Object.hasOwn(node, GROUP);
}
