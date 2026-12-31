import { z } from "zod";

type Schema = z.core.$ZodType;

type Part = { readonly key: string | null; readonly schema: Schema };

type Wrapper = {
  readonly parts: readonly Part[];
  with(change: (part: Schema) => Schema): Schema;
};

export const ALLOWED_WRAPPERS = "z.object, z.array, z.union, .optional() or .nullable()";

function around(part: Schema, rebuild: (part: Schema) => Schema): Wrapper {
  return { parts: [{ key: null, schema: part }], with: (change) => rebuild(change(part)) };
}

/** The parts of a schema that a Resource type may sit in, by their `key` in an object, and `with`, the same schema around changed parts. The one list of those wrappers; `undefined` for any other schema. */
export function wrapperOf(schema: Schema): Wrapper | undefined {
  if (schema instanceof z.ZodOptional) {
    return around(schema.unwrap(), (innerType) => schema.clone({ ...schema.def, innerType }));
  }
  if (schema instanceof z.ZodNullable) {
    return around(schema.unwrap(), (innerType) => schema.clone({ ...schema.def, innerType }));
  }
  if (schema instanceof z.ZodArray) {
    return around(schema.element, (element) => schema.clone({ ...schema.def, element }));
  }
  if (schema instanceof z.ZodObject) {
    const shape: Readonly<Record<string, Schema>> = schema.shape;
    const fields = Object.entries(shape);
    return {
      parts: fields.map(([key, field]) => ({ key, schema: field })),
      with: (change) =>
        schema.clone({
          ...schema.def,
          shape: Object.fromEntries(fields.map(([key, field]) => [key, change(field)])),
        }),
    };
  }
  if (schema instanceof z.ZodUnion) {
    const options: readonly Schema[] = schema.options;
    return {
      parts: options.map((option) => ({ key: null, schema: option })),
      with: (change) => schema.clone({ ...schema.def, options: options.map(change) }),
    };
  }
  return undefined;
}
