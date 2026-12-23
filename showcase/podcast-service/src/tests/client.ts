import { onTestFinished } from "vitest";
import { z } from "zod";

import { type PodcastService, type PodcastServiceOptions, startPodcastService } from "../index.ts";

const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number(),
  detail: z.string(),
});

const showSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  followerCount: z.number(),
  createdAt: z.iso.datetime(),
});

const showPageSchema = z.strictObject({
  items: z.array(showSchema),
  nextCursor: z.string().nullable(),
});

const LONG_PROCESSING_MS = 60_000;

export const ANA = "token-ana";
export const BEN = "token-ben";

export const NIGHT_TRAINS = {
  title: "Night Trains",
  description: "Stories from sleeper cars",
};

export async function start(options: Partial<PodcastServiceOptions> = {}): Promise<PodcastService> {
  const service = await startPodcastService({
    accounts: [
      { token: ANA, senderEmailVerified: true, shows: [], episodes: [] },
      { token: BEN, senderEmailVerified: true, shows: [], episodes: [] },
    ],
    processingMs: LONG_PROCESSING_MS,
    faults: [],
    ...options,
  });
  onTestFinished(() => service.stop());
  return service;
}

export function get(service: PodcastService, path: string, token = ANA): Promise<Response> {
  return fetch(`${service.url}${path}`, { headers: { authorization: `Bearer ${token}` } });
}

export function createShow(
  service: PodcastService,
  show: unknown = NIGHT_TRAINS,
  token = ANA,
): Promise<Response> {
  return fetch(`${service.url}/shows`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(show),
  });
}

export async function showIn(response: Response): Promise<z.infer<typeof showSchema>> {
  return showSchema.parse(await response.json());
}

export async function showPageIn(response: Response): Promise<z.infer<typeof showPageSchema>> {
  return showPageSchema.parse(await response.json());
}

export async function problemIn(response: Response): Promise<z.infer<typeof problemSchema>> {
  return problemSchema.parse(await response.json());
}
