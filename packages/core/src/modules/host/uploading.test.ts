import type { Buffer } from "node:buffer";
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { afterAll, beforeAll, describe, expect, onTestFinished, test } from "vitest";
import { z } from "zod";

import { buildFixture } from "./tests/build-fixture.ts";
import { listen } from "./tests/proxy-server.ts";
import { ROOM_FOR_A_LOADED_MACHINE, startFixture } from "./tests/start-fixture.ts";

const MEGABYTE = 1024 * 1024;
const FILE_SIZE = 512 * MEGABYTE;
const MOST_MEMORY = 300 * MEGABYTE;

let built = "";

beforeAll(() => {
  built = buildFixture();
});

afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

function largeFile(): string {
  const folder = mkdtempSync(join(tmpdir(), "aclx-uploading-"));
  onTestFinished(() => {
    rmSync(folder, { recursive: true, maxRetries: 5 });
  });
  const path = join(folder, "recording.mp3");
  writeFileSync(path, "");
  truncateSync(path, FILE_SIZE);
  return path;
}

async function upload(answer: RequestListener, ...options: readonly string[]): Promise<unknown> {
  const url = `http://127.0.0.1:${await listen(createServer(answer))}`;
  const child = startFixture(built, ["uploads", url, largeFile(), ...options]);
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  return JSON.parse(`${stdout}${stderr}`) as unknown;
}

const uploadedSchema = z.object({ data: z.object({ mostMemory: z.number() }) });

describe("a process that uploads a file", ROOM_FOR_A_LOADED_MACHINE, () => {
  test("holds only a part of it in memory", async () => {
    let received = 0;

    const envelope = await upload((request, response) => {
      request
        .on("data", (chunk: Buffer) => {
          received += chunk.byteLength;
        })
        .on("end", () => response.writeHead(201).end());
    });

    expect(uploadedSchema.parse(envelope).data.mostMemory).toBeLessThan(MOST_MEMORY);
    expect(received).toBeGreaterThan(FILE_SIZE);
  });

  test.each([
    { limit: "that of the client", options: ["--timeout-ms", "500"], code: "UNAVAILABLE" },
    { limit: "--timeout", options: ["--timeout", "1s"], code: "DEADLINE_EXCEEDED" },
  ])("ends at its limit, $limit, when the service reads no more", async ({ options, code }) => {
    const envelope = await upload(() => undefined, ...options);

    expect(envelope).toMatchObject({ error: { code, outcome: "unknown" } });
  });
});
