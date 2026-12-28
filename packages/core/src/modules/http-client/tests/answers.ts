import type { RequestListener } from "node:http";

import { z } from "zod";

import { type HttpClient, type HttpResult, httpFail } from "../../../http.ts";
import { type Service, startService } from "./service.ts";

export const SAME_SHOW = {
  method: "PUT",
  path: ["shows", "1"],
  body: { title: "Night Trains" },
} as const;
const AT_ONCE = { "retry-after": "0" };

export const drop: RequestListener = (request) => request.socket.destroy();

export const breakOff: RequestListener = (request, response) => {
  response.writeHead(200, { "content-length": "100" });
  response.write("{", () => request.socket.destroy());
};

/** Answers with a status, and by default asks to be asked again at once. */
export function answering(
  status: number,
  headers: Readonly<Record<string, string>> = AT_ONCE,
): RequestListener {
  return (_request, response) => response.writeHead(status, headers).end("{}");
}

/** Starts a service that gives one answer after the other, and then the last one again. */
export async function inTurn(...answers: readonly RequestListener[]): Promise<Service> {
  let next = 0;
  return startService((request, response) => {
    answers[Math.min(next, answers.length - 1)]?.(request, response);
    next += 1;
  });
}

export async function reported(sent: Promise<HttpResult<z.core.util.JSONType>>) {
  const found = await sent;
  return found.ok ? found.value : httpFail(found);
}

export async function readShows(service: HttpClient) {
  return reported(service.read({ path: ["shows"], reply: z.json() }));
}
