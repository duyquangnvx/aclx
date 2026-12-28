import { defineCommand, fail } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { resourceIdSchema } from "../../modules/service-client/resource-id.ts";
import { lookupFailure } from "../lookup-failure.ts";

const EMAIL_NOT_VERIFIED = "tag:podcast-service.example,2026:sender-email-not-verified";
const KEY_IN_PROGRESS = "tag:podcast-service.example,2026:idempotency-key-in-progress";
const KEY_REUSED = "tag:podcast-service.example,2026:idempotency-key-reused";

const announcementSchema = z.object({
  id: z.string(),
  recipientCount: z.int().describe("How many people it was sent to"),
});

export const input = {
  show: resourceIdSchema.describe("The Show's ID"),
  message: z.string().min(1).describe("The text to send"),
  test: z
    .boolean()
    .default(false)
    .describe("Send it only to the account's owner, which needs no --yes"),
};

export default defineCommand({
  description: "Send an Announcement to a Show's followers",
  input,
  output: announcementSchema,
  execution: { effect: "write", idempotency: "keyed", confirm: ({ test }) => !test },
  cli: { positional: ["show"], file: ["message"] },
  examples: [
    {
      description: "Try a message out on the account's owner",
      input: { show: "show_5f0c2b9e7a41d368", message: "Season two starts on Monday.", test: true },
    },
    {
      description: "Send it to every follower",
      input: { show: "show_5f0c2b9e7a41d368", message: "Season two starts on Monday." },
    },
  ],
  errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED", "USER_ACTION_REQUIRED", "CONFLICT"],
  run: async ({ input: { show, message, test }, idempotencyKey, deps: { service } }) => {
    const sent = await service.write({
      method: "POST",
      path: ["shows", show, "announcements"],
      body: { message, test },
      idempotencyKey,
      reply: announcementSchema,
      refusals: [403, 404, EMAIL_NOT_VERIFIED, KEY_IN_PROGRESS, KEY_REUSED],
    });
    if (sent.ok) return sent.value;
    if (sent.reason !== "refused") return httpFail(sent);
    switch (sent.refusal) {
      case EMAIL_NOT_VERIFIED:
        return fail("USER_ACTION_REQUIRED", {
          message:
            "The account's owner must verify the sender email before it can send an Announcement, a test included. Ask the user to do it",
          outcome: sent.outcome,
        });
      case KEY_IN_PROGRESS:
        return fail("CONFLICT", {
          message:
            "The first request with this Idempotency key is still being processed, so the Announcement may or may not have been sent. Repeat the command later with the same key to get its result",
          outcome: "unknown",
        });
      case KEY_REUSED:
        return fail("CONFLICT", {
          message:
            "The Idempotency key was already used with another Show, message or --test, so this Announcement was not sent. Give it a new key",
          outcome: sent.outcome,
          strategy: "correct_input",
        });
      case 403:
      case 404:
        return lookupFailure(sent);
    }
  },
});
