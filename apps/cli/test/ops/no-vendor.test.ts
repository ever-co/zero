/**
 * Nothing under `src/ops/` nor the ops command files imports a concrete deploy target, a Git-host
 * SDK, a model vendor SDK, or a hosted-platform billing API. The ops verbs depend on the
 * `DeployTargetOps` INTERFACE only, resolved by the kernel (T014, CON-001, Principle 8).
 */

import { describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "..", "..", "src");

/** Forbidden module specifiers — a concrete vendor edge leaking into the CLI ops layer. */
const FORBIDDEN = [
  "@ever-zero/plugin-deploy", // any concrete deploy-target plugin
  "@vercel/", // hosted platform SDKs
  "vercel",
  "@octokit/", // Git-host SDKs
  "simple-git",
  "isomorphic-git",
  "openai", // model vendor SDKs
  "@anthropic-ai/",
  "@aws-sdk/",
  "stripe", // billing APIs
];

const OPS_FILES = [
  "ops/contracts.ts",
  "ops/artifact.ts",
  "ops/environments.ts",
  "ops/secrets-provider.ts",
  "ops/deploy-ops.ts",
  "commands/deploy.ts",
  "commands/promote.ts",
  "commands/rollback.ts",
  "commands/logs.ts",
  "commands/inspect.ts",
  "commands/alias.ts",
  "commands/domains.ts",
  "commands/env.ts",
  "commands/link.ts",
  "commands/pull.ts",
];

describe("no vendor edge in the ops layer (CON-001, Principle 8)", () => {
  it("no ops source imports a concrete deploy target / git host / model vendor / billing SDK", async () => {
    for (const rel of OPS_FILES) {
      const src = await fs.readFile(path.join(SRC, rel), "utf8");
      const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
      for (const spec of imports) {
        for (const bad of FORBIDDEN) {
          expect(spec.startsWith(bad), `${rel} imports forbidden vendor "${spec}"`).toBe(false);
        }
      }
    }
  });

  it("the ops layer depends on the DeployTargetOps interface, resolved via the kernel ref", async () => {
    const deployOps = await fs.readFile(path.join(SRC, "ops", "deploy-ops.ts"), "utf8");
    expect(deployOps).toContain("DeployTargetOps");
    expect(deployOps).toContain("providerRef");
  });
});
