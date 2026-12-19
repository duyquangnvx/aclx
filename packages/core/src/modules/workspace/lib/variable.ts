/** The name of a CLI's own environment variable: its name upper-cased, every other character `_`, then the suffix. */
export function cliVariable(cliName: string, suffix: string): string {
  return `${cliName.toUpperCase().replaceAll(/[^A-Z0-9]/gu, "_")}_${suffix}`;
}
