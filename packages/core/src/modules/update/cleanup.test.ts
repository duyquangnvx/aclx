import { rm } from "node:fs/promises";

import { expect, test, vi } from "vitest";

import { freshDirectory, installed, latest, npm, updateCheck } from "./tests/setup.ts";

vi.mock(import("node:fs/promises"), async (original) => {
  const actual = await original();
  return { ...actual, rm: vi.fn<typeof actual.rm>(actual.rm) };
});

test("an npm cache that cannot be removed is a warning beside the answer", async () => {
  const packageRoot = await installed(await freshDirectory());
  vi.mocked(rm).mockRejectedValueOnce(Object.assign(new Error("simulated"), { code: "EBUSY" }));

  const { envelope, exitCode } = await updateCheck({ npm: npm(latest("1.4.0")), packageRoot });

  expect(envelope).toMatchObject({
    ok: true,
    data: { latest: "1.4.0", upToDate: true },
    meta: {
      warnings: [{ code: "CLEANUP_FAILED", message: "Removing the Run's temporary files failed" }],
    },
  });
  expect(exitCode).toBe(0);
});
