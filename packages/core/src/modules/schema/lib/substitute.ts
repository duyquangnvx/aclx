import type { z } from "zod";

import { type DefinedType, resourceTypeOf } from "./define-type.ts";
import { holdsResourceType } from "./holds.ts";
import { wrapperOf } from "./wrappers.ts";

type Schema = z.core.$ZodType;

type Substitution = {
  readonly stand: (type: DefinedType, from: Schema) => Schema;
  readonly rebuilt?: (to: Schema, from: Schema) => void;
};

/** The schema with what `stand` gives in place of each Resource type; `rebuilt` hears of each wrapper made anew around one. A schema that holds none comes back as it is. */
export function substitute(schema: Schema, how: Substitution): Schema {
  if (!holdsResourceType(schema)) return schema;
  const type = resourceTypeOf(schema);
  if (type !== undefined) return how.stand(type, schema);
  const to = wrapperOf(schema)?.with((part) => substitute(part, how)) ?? schema;
  how.rebuilt?.(to, schema);
  return to;
}
