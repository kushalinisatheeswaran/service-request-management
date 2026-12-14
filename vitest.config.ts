import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    fileParallelism: false,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["tests/unit/**/*.test.ts"],
          testTimeout: 10000,
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          setupFiles: ["./tests/helpers/setup-env.ts"],
          fileParallelism: false,
          maxWorkers: 1,
          sequence: {
            concurrent: false,
          },
          testTimeout: 60000,
          hookTimeout: 45000,
        },
      },
    ],
  },
});
