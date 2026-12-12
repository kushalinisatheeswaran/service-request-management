import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    fileParallelism: false,
    setupFiles: ["./tests/helpers/setup-env.ts"],
    include: ["tests/**/*.test.ts"],
  },
});
