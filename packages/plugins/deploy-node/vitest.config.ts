import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Tests live next to the sources (src/*.test.ts) and import the source directly (no build step).
    include: ["src/**/*.test.ts"],
    coverage: {
      include: ["src/**"],
      exclude: [
        // `deploy-target.ts` is a PURE type re-export barrel: it contains ONLY `export type { … }`
        // from @ever-zero/core, which TypeScript fully erases at compile time. There is NO executable
        // runtime statement to cover (v8 still instruments the file and reports it as 0%), so it is
        // excluded as genuinely non-executable rather than gamed with a fake test.
        "src/deploy-target.ts",
      ],
    },
  },
});
