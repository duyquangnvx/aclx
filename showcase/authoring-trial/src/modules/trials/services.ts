const FOLLOWERS_PER_SHOW = 40;

/**
 * What an agent's shell can reach: in Claude Code's sandbox nothing but the HTTP proxy on this local port, whose
 * `certificate` its programs trust, and without the sandbox whatever the user can.
 */
export type Shell =
  | { readonly sandboxed: true; readonly proxyPort: number; readonly certificate: string }
  | { readonly sandboxed: false };

/** The services an agent works with, at the addresses it knows, and what a text for it says about them. */
export interface TrialServices {
  readonly urls: readonly string[];
  readonly shell: Shell;
  readonly briefValues: Readonly<Record<string, string>>;
  readonly stop: () => Promise<void>;
}

export function numbered(index: number): string {
  return String(index + 1).padStart(2, "0");
}

export function show(prefix: string, index: number) {
  const number = numbered(index);
  return {
    id: `show_${prefix}${number}`,
    title: `Harbour Stories ${number}`,
    description: `Season ${number} of life by the sea`,
    followerCount: (index + 1) * FOLLOWERS_PER_SHOW,
    createdAt: `2026-03-${number}T08:00:00.000Z`,
  };
}
