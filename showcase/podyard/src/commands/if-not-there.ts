/** What to do when a lookup after an uncertain write does not find what it was to create; `again` is the repeat. */
export function ifNotThere(again: string): string {
  return `If it is not there, wait and look again, since the request may still be carried out, before you ${again}.`;
}
