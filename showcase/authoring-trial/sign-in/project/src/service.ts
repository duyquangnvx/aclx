import { z } from "zod";

const MS_PER_SECOND = 1000;

export const showSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  followerCount: z.number(),
  createdAt: z.iso.datetime(),
});

const showsSchema = z.object({ items: z.array(showSchema), nextCursor: z.string().nullable() });
const statusSchema = z.object({ status: z.literal("ok") });
const problemSchema = z.object({ detail: z.string() });

export type Show = z.infer<typeof showSchema>;
export type ShowPage = z.infer<typeof showsSchema>;
export type Status = z.infer<typeof statusSchema>;

export type Refusal =
  | { readonly ok: false; readonly reason: "no-token" }
  | {
      readonly ok: false;
      readonly reason: "refused";
      readonly status: number;
      readonly detail: string;
    }
  | { readonly ok: false; readonly reason: "too-many-requests"; readonly retryAfterMs: number }
  | { readonly ok: false; readonly reason: "unavailable" }
  | { readonly ok: false; readonly reason: "no-reply"; readonly cause: "timeout" | "network" };

export type Answer<T> = { readonly ok: true; readonly value: T } | Refusal;

/** The podcast service that `http-api/` describes. A reply that is not what it says there throws. */
export interface Service {
  readonly status: () => Promise<Answer<Status>>;
  readonly show: (id: string) => Promise<Answer<Show>>;
  readonly shows: (page: {
    readonly limit: number;
    readonly cursor: string | undefined;
  }) => Promise<Answer<ShowPage>>;
}

export interface ServiceOptions {
  readonly url: string;
  readonly token: string;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export function createService({ url, token, timeoutMs, signal }: ServiceOptions): Service {
  async function send<T>(path: string, reply: z.ZodType<T>): Promise<Answer<T>> {
    const limit = AbortSignal.timeout(timeoutMs);
    let response: Response;
    let body: string;
    try {
      response = await fetch(new URL(path, url), {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.any([signal, limit]),
      });
      body = await response.text();
    } catch {
      return { ok: false, reason: "no-reply", cause: limit.aborted ? "timeout" : "network" };
    }
    if (response.ok) return { ok: true, value: reply.parse(JSON.parse(body)) };
    switch (response.status) {
      case 401:
        return { ok: false, reason: "no-token" };
      case 429: {
        const seconds = z.coerce.number().parse(response.headers.get("retry-after"));
        return { ok: false, reason: "too-many-requests", retryAfterMs: seconds * MS_PER_SECOND };
      }
      case 503:
        return { ok: false, reason: "unavailable" };
      default: {
        const { detail } = problemSchema.parse(JSON.parse(body));
        return { ok: false, reason: "refused", status: response.status, detail };
      }
    }
  }

  return {
    status: async () => send("/status", statusSchema),
    show: async (id) => send(`/shows/${encodeURIComponent(id)}`, showSchema),
    shows: async ({ limit, cursor }) => {
      const query = new URLSearchParams({ limit: String(limit) });
      if (cursor !== undefined) query.set("cursor", cursor);
      return send(`/shows?${query.toString()}`, showsSchema);
    },
  };
}
