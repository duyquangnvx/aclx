import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { expect, onTestFinished, test } from "vitest";
import { z } from "zod";

const MAIN = join(import.meta.dirname, "..", "main.ts");

const startedSchema = z.strictObject({ url: z.url(), token: z.string() });
const showsSchema = z.object({ items: z.array(z.object({ title: z.string() })) });

function startMain(): ChildProcess {
  const child = fork(MAIN, [], { execArgv: [], silent: true });
  onTestFinished(async () => {
    const ended = once(child, "exit");
    child.kill();
    await ended;
  });
  return child;
}

test("the program prints where its service listens and a token that its account takes", async () => {
  const { stdout } = startMain();
  if (stdout === null) throw new Error("Expected the program's output to be piped");

  const [line] = z.tuple([z.string()]).parse(await once(createInterface(stdout), "line"));

  const { url, token } = startedSchema.parse(JSON.parse(line));
  const reply = await fetch(`${url}/shows`, { headers: { authorization: `Bearer ${token}` } });
  expect(reply.status).toBe(200);
  expect(showsSchema.parse(await reply.json()).items).toEqual([{ title: "Tide Tables" }]);
});
