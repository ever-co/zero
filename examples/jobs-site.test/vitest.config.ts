import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Vitest config for the jobs-site acceptance fixture.
 *
 * - Tests live under `test/`.
 * - Golden snapshots resolve into the example repo's `.ever/evals/` — the committed eval gate any
 *   distilled Tier-2 template must pass (FR-021, quickstart §8). The example repo stays code-free; a
 *   `*.snap` under `.ever/evals/` is framework-owned data, not application code.
 * - The fixtures root is `fixtures/`.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Pin golden snapshots into examples/jobs-site/.ever/evals/ (FR-021, §24.5).
    resolveSnapshotPath: (testPath, snapExtension) => {
      const file = testPath.replace(/\\/g, "/").split("/").pop() ?? "snapshot";
      return join(HERE, "..", "jobs-site", ".ever", "evals", `${file}${snapExtension}`);
    },
  },
});
