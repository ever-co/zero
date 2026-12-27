import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // `tsc` compiles the tests next to the sources too; run only the sources.
    exclude: ["dist/**", "node_modules/**"],
    environment: "node",
    coverage: {
      include: ["src/**"],
      exclude: [
        // `contract.ts` is a PURE type re-export barrel: it contains ONLY `export type { … }` from
        // @ever-zero/core, which TypeScript fully erases at compile time. There is NO executable runtime
        // statement to cover (v8 still instruments the file and reports it as 0%), so it is excluded
        // as genuinely non-executable rather than gamed with a fake test.
        "src/contract.ts",
      ],
    },
  },
});
