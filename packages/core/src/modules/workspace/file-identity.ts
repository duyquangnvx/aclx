/** Two names with the same identity are one file on some supported system: macOS and Windows ignore case, and macOS the Unicode normal form. */
export function fileIdentity(name: string): string {
  return name.toWellFormed().normalize("NFD").toLowerCase().toUpperCase().normalize("NFD");
}
