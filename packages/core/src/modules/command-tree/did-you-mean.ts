const MAX_SUGGESTION_DISTANCE = 2;

function editDistance(from: string, to: string): number {
  let previous = Array.from({ length: to.length + 1 }, (_, column) => column);
  for (let row = 0; row < from.length; row++) {
    const next = [row + 1];
    for (let column = 0; column < to.length; column++) {
      const substitution = (previous[column] ?? 0) + (from[row] === to[column] ? 0 : 1);
      const insertion = (next[column] ?? 0) + 1;
      const deletion = (previous[column + 1] ?? 0) + 1;
      next.push(Math.min(substitution, insertion, deletion));
    }
    previous = next;
  }
  return previous[to.length] ?? 0;
}

export function didYouMean(typed: string, names: readonly string[]): readonly string[] {
  return names
    .map((name) => ({ name, distance: editDistance(typed, name) }))
    .filter(({ distance }) => distance <= MAX_SUGGESTION_DISTANCE)
    .toSorted((a, b) => a.distance - b.distance || a.name.localeCompare(b.name))
    .map(({ name }) => name);
}
