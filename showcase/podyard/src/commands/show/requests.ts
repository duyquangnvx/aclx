import { jsonReply } from "../../modules/service-client/json.ts";
import type { Result, ServiceClient } from "../../modules/service-client/service-client.ts";
import { type Show, showSchema } from "./show.ts";

export async function getShow(
  service: ServiceClient,
  id: string,
): Promise<Result<Show, "not_applied", 403 | 404>> {
  return service.read({
    path: ["shows", id],
    reply: jsonReply(showSchema),
    refusals: [403, 404],
  });
}
