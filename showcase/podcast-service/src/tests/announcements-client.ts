import { once } from "node:events";
import { request } from "node:http";

import { z } from "zod";

import type { PodcastService, PodcastServiceOptions } from "../index.ts";
import { ANA, BEN, get, start } from "./client.ts";

const announcementSchema = z.strictObject({ id: z.string().min(1), recipientCount: z.number() });

export const CLEO = "token-cleo";

export const NEW_SEASON = { message: "Season two starts on Monday.", test: false };

function show(id: string, followerCount: number) {
  return { id, title: id, description: "", followerCount, createdAt: "2026-03-01T08:00:00.000Z" };
}

const ACCOUNTS = [
  {
    token: ANA,
    senderEmailVerified: true,
    shows: [show("show_tide", 1200), show("show_fog", 8)],
    episodes: [],
  },
  { token: BEN, senderEmailVerified: true, shows: [show("show_rail", 35)], episodes: [] },
  { token: CLEO, senderEmailVerified: false, shows: [show("show_moss", 4)], episodes: [] },
];

export function startWithFollowers(
  faults: PodcastServiceOptions["faults"] = [],
): Promise<PodcastService> {
  return start({ accounts: ACCOUNTS, faults });
}

interface Sending {
  readonly token?: string;
  readonly showId?: string;
  readonly announcement?: unknown;
  readonly idempotencyKey?: string;
}

function messageOf(
  service: PodcastService,
  { token = ANA, showId = "show_tide", announcement = NEW_SEASON, idempotencyKey }: Sending,
) {
  return {
    url: `${service.url}/shows/${showId}/announcements`,
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(idempotencyKey === undefined ? {} : { "idempotency-key": idempotencyKey }),
    },
    body: JSON.stringify(announcement),
  };
}

export function announce(service: PodcastService, sending: Sending = {}): Promise<Response> {
  const { url, ...init } = messageOf(service, sending);
  return fetch(url, init);
}

/** Sends the Announcement, hangs up, and returns once the service has received it. */
export async function announceAndHangUp(service: PodcastService, sending: Sending): Promise<void> {
  const { url, method, headers, body } = messageOf(service, sending);
  const client = request(url, { method, headers });
  client.on("error", () => client.destroy());
  client.end(body);
  await once(client, "finish");
  client.destroy();
  await get(service, "/shows");
}

export async function announcementIn(
  response: Response,
): Promise<z.infer<typeof announcementSchema>> {
  return announcementSchema.parse(await response.json());
}
