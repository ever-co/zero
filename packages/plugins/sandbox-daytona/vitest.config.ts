/** Offline unit coverage plus opt-in live tests for 057 FR-005. */
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["test/**/*.test.ts"], environment: "node" } });
