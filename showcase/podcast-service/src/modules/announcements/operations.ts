import { randomBytes } from "node:crypto";

import { z } from "zod";

import type { StartingAccount } from "../accounts/accounts.ts";
import { readJson } from "../http/input.ts";
import { onItem, type Operation } from "../http/operation.ts";
import { json, problem } from "../http/reply.ts";
import { createIdempotencyKeys } from "../idempotency/keys.ts";
import type { ShowStore } from "../shows/store.ts";

const ID_BYTES = 8;

const newAnnouncementSchema = z.strictObject({ message: z.string().min(1), test: z.boolean() });

const SENDER_NOT_VERIFIED = problem(
  403,
  "The account's owner must verify the sender email before it can send an Announcement.",
  {},
  {
    type: "tag:podcast-service.example,2026:sender-email-not-verified",
    title: "Sender email not verified",
  },
);

export function announcementOperations(
  accounts: readonly StartingAccount[],
  shows: ShowStore,
): Record<"sendAnnouncement", Operation> {
  const keys = createIdempotencyKeys();
  const verified = new Set(
    accounts.filter((account) => account.senderEmailVerified).map((account) => account.token),
  );

  return {
    sendAnnouncement: onItem(
      "POST",
      "/shows",
      "/announcements",
      async ({ token, headers, body, create }, showId) => {
        const input = readJson(newAnnouncementSchema, body);
        if (!input.ok) return input.reply;
        const show = shows.find(token, showId);
        if (!show.ok) return show.reply;
        if (!verified.has(token)) return SENDER_NOT_VERIFIED;
        const content = { showId, ...input.value };
        return keys.once({ token, headers, content }, async () => {
          const announcement = await create(content, () => ({
            id: `announcement_${randomBytes(ID_BYTES).toString("hex")}`,
            recipientCount: input.value.test ? 1 : show.value.followerCount,
          }));
          return json(201, announcement);
        });
      },
    ),
  };
}
