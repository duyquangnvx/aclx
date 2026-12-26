import { z } from "zod";

import { readJson, readQuery } from "../http/input.ts";
import { onItem, onPath, type Operation } from "../http/operation.ts";
import { pageOf, pageParameters } from "../http/page.ts";
import { json } from "../http/reply.ts";
import type { ShowStore } from "./store.ts";

const SHORTEST_LISTENER_PASSWORD = 8;

const newShowSchema = z.strictObject({ title: z.string().min(1), description: z.string() });
const listenerPasswordSchema = z.strictObject({
  password: z.string().min(SHORTEST_LISTENER_PASSWORD),
});
const listSchema = z.strictObject({ title: z.string().optional(), ...pageParameters });

export function showOperations(
  shows: ShowStore,
): Record<"createShow" | "listShows" | "getShow" | "setListenerPassword", Operation> {
  return {
    createShow: onPath("POST", "/shows", async ({ token, body, create }) => {
      const input = readJson(newShowSchema, body);
      if (!input.ok) return input.reply;
      const show = await create(input.value, () => shows.create(token, input.value));
      return json(201, show);
    }),
    listShows: onPath("GET", "/shows", ({ token, query }) => {
      const input = readQuery(listSchema, query);
      if (!input.ok) return input.reply;
      const { title } = input.value;
      const page = pageOf(
        shows.list(token),
        (show) => title === undefined || show.title === title,
        input.value,
      );
      return page.ok ? json(200, page.value) : page.reply;
    }),
    getShow: onItem("GET", "/shows", "", ({ token }, id) => {
      const show = shows.find(token, id);
      return show.ok ? json(200, show.value) : show.reply;
    }),
    setListenerPassword: onItem(
      "PUT",
      "/shows",
      "/listener-password",
      async ({ token, body, change }, id) => {
        const input = readJson(listenerPasswordSchema, body);
        if (!input.ok) return input.reply;
        const { password } = input.value;
        const show = await change(id, { password }, () =>
          shows.setListenerPassword(token, id, password),
        );
        return show.ok ? json(200, show.value) : show.reply;
      },
    ),
  };
}
