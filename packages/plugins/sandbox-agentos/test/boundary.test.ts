/**
 * @ever-zero/plugin-sandbox-agentos — the vendor-neutral boundary (054, T029; FR-011, NFR-003;
 * contract sandbox-provider-seam I10; the deploy-vercel / git-gitlab / sandbox-vercel precedent).
 *
 * The backend is INTRODUCED (defined as a provider/host) ONLY in this named integration package:
 *   - the kernel's `resolve-sandbox.ts` LOAD-BEARING code (comments stripped) names NO backend —
 *     the selection / degrade logic stays generic over `ServerSandboxBackend`;
 *   - `@ever-zero/core`'s `policy/sandbox.ts` code names `'agentos'` ONLY as the RE-STATED open-union
 *     member (the one place the core may name a backend, exactly like `'vercel-sandbox'`);
 *   - `node:vm` stays the LOCKED default; `'agentos'` never enters the commercial list.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS,
  DEFAULT_SERVER_SANDBOX_BACKEND,
} from "@ever-zero/core";

/** Strip line + block comments so only LOAD-BEARING code is scanned (JSDoc examples are allowed). */
function codeOnly(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function readRepoFile(relFromPackage: string): string {
  return readFileSync(fileURLToPath(new URL(relFromPackage, import.meta.url)), "utf8");
}

describe("the core seam + kernel resolver stay vendor-neutral (FR-011, I10)", () => {
  it("kernel resolve-sandbox.ts load-bearing code names NO backend", () => {
    const source = readRepoFile("../../../kernel/src/lifecycle/resolve-sandbox.ts");
    const code = codeOnly(source).toLowerCase();
    expect(code).not.toContain("agentos");
    expect(code).not.toContain("vercel");
    expect(code).not.toContain("rivet");
  });

  it("core policy/sandbox.ts names 'agentos' ONLY as the open-union member (one code occurrence)", () => {
    const source = readRepoFile("../../../core/src/policy/sandbox.ts");
    const code = codeOnly(source);
    const occurrences = code.match(/agentos/gi) ?? [];
    expect(occurrences).toHaveLength(1); // the `| "agentos"` union member — nothing else
  });

  it("node:vm stays the LOCKED default and agentos never becomes commercial/default (NFR-003)", () => {
    expect(DEFAULT_SERVER_SANDBOX_BACKEND).toBe("node:vm");
    expect(COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS).not.toContain("agentos");
    expect(COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS).toContain("vercel-sandbox");
  });

  it("the declarative fixtures carry the selection NAME + non-secret config only (NFR-006)", () => {
    const selfHosted = readRepoFile("../fixtures/ever.yml");
    const managed = readRepoFile("../fixtures/ever.managed.yml");
    expect(selfHosted).toContain("sandbox: agentos");
    expect(managed).toContain("tokenName: AGENTOS_TOKEN"); // BY NAME…
    for (const doc of [selfHosted, managed]) {
      expect(doc).not.toMatch(/value:\s*\S|secret:\s*\S|token:\s*[A-Za-z0-9]/); // …never a value
      expect(doc).not.toMatch(/require\(|import\s|=>/); // facts, not code (Principle 1)
    }
  });
});
