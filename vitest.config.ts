import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/**/*.test.ts",
      "showcase/*/src/**/*.test.ts",
      "lint/rules/**/*.test.js",
    ],
    maxWorkers: 4,
  },
});
