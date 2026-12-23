import { defineConfig } from "vitest/config";

const TEST_TIMEOUT_MS = 60_000;

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["*.test.ts"],
    testTimeout: TEST_TIMEOUT_MS,
    maxWorkers: 4,
  },
});
