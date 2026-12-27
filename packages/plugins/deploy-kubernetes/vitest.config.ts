import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // `tsc` compiles the tests next to the sources too; run only the sources.
    exclude: ["dist/**", "node_modules/**"],
  },
});
