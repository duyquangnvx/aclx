import { defineConfig } from "vitest/config";

const PODYARD = "showcase/podyard/src/**/*.test.ts";

export default defineConfig({
  test: {
    maxWorkers: 4,
    projects: [
      {
        test: {
          name: "source",
          include: [
            "packages/*/src/**/*.test.ts",
            "showcase/*/src/**/*.test.ts",
            "lint/rules/**/*.test.ts",
          ],
          exclude: [PODYARD, "**/node_modules/**"],
        },
      },
      {
        test: {
          name: "podyard",
          include: [PODYARD],
          globalSetup: "showcase/podyard/src/tests/core-is-built.ts",
        },
      },
    ],
  },
});
