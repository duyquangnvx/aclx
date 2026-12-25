type Fewer = readonly [0, 0, 1, 2, 3, 4, 5, 6, 7];

/** How many levels below a schema a type still looks into. */
export type Levels = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/** How deep the types search a schema, which may refer to itself, for a Resource type or a Collection. */
export type SearchDepth = 8;

export type Below<L extends Levels> = Fewer[L];
