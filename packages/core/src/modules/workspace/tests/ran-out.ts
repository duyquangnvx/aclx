export const LIMIT_MS = 30_000;

export function ranOut(outcome: string, strategy: string) {
  return {
    ok: false,
    error: {
      code: "DEADLINE_EXCEEDED",
      message: "The limit of --timeout 30s ran out",
      outcome,
      recovery: { strategy },
      details: { timeoutMs: LIMIT_MS },
    },
  };
}
