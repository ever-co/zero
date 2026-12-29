import { defineConfig } from "vitest/config";

// Independent file-backed connections exercise real durable commits.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 30_000 } });
