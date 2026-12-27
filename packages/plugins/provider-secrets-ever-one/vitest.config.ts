import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // the first test pays the cold import of the Ever One client; a loaded Windows box can exceed 5 s
    testTimeout: 30_000,
  },
});
