/**
 * @ever-zero/plugin-sandbox-agentos — the static manifest/descriptor is readable WITHOUT executing the
 * plugin (054, T014; FR-007/FR-017, NFR-002/NFR-007; §73.2; contract sandbox-agentos I9/I11).
 *
 * The `package.json` `ever` block (the 053 census enrichment: `provides`/`category`/`kind`/
 * `selectionKey`/least-privilege `needs`) is asserted from the RAW FILE — read-before-execute —
 * and pinned against the exported `AGENTOS_MANIFEST`/`AGENTOS_SANDBOX_DESCRIPTOR` so the two can
 * never drift. The backend is OSS (`commercial: false`), the managed needs are BY NAME, and the
 * self-hosted DEFAULT needs NOTHING.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS, DEFAULT_SERVER_SANDBOX_BACKEND, isCommercialOptInBackend } from "@ever-zero/core";
import {
  AGENTOS_MANAGED_TOKEN_NAME,
  AGENTOS_MANIFEST,
  AGENTOS_SANDBOX_DESCRIPTOR,
  AGENTOS_SELECTION_ID,
  SERVER_SANDBOX_AGENTOS_TOKEN_ID,
} from "../src/manifest.js";

const pkgPath = fileURLToPath(new URL("../package.json", import.meta.url));
const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
  name: string;
  ever: {
    name: string;
    provides: string[];
    category: string;
    kind: string;
    selectionKey: string;
    needs: Record<string, unknown>;
  };
};

describe("the static package.json ever manifest (read-before-execute, §73.2)", () => {
  it("declares provides ['ever.sandbox'] + the 053 enrichment fields", () => {
    expect(pkg.name).toBe("@ever-zero/plugin-sandbox-agentos");
    expect(pkg.ever.provides).toEqual(["ever.sandbox"]);
    expect(pkg.ever.category).toBe("sandbox");
    expect(pkg.ever.kind).toBe("provider");
    expect(pkg.ever.selectionKey).toBe("sandbox");
  });

  it("the self-hosted DEFAULT needs NOTHING — no net, no secrets (creds-free, net-free)", () => {
    expect(pkg.ever.needs).toEqual({});
  });

  it("the exported AGENTOS_MANIFEST mirrors the file byte-for-byte (no drift)", () => {
    expect(AGENTOS_MANIFEST.name).toBe(pkg.ever.name);
    expect([...AGENTOS_MANIFEST.provides]).toEqual(pkg.ever.provides);
    expect(AGENTOS_MANIFEST.category).toBe(pkg.ever.category);
    expect(AGENTOS_MANIFEST.kind).toBe(pkg.ever.kind);
    expect(AGENTOS_MANIFEST.selectionKey).toBe(pkg.ever.selectionKey);
    expect(AGENTOS_MANIFEST.needs).toEqual(pkg.ever.needs);
  });
});

describe("the AGENTOS_SANDBOX_DESCRIPTOR (NFR-007)", () => {
  it("carries the selection/token/backend identity", () => {
    expect(AGENTOS_SANDBOX_DESCRIPTOR.selectionId).toBe(AGENTOS_SELECTION_ID);
    expect(AGENTOS_SANDBOX_DESCRIPTOR.providesToken).toBe("ever.sandbox");
    expect(AGENTOS_SANDBOX_DESCRIPTOR.backendToken).toBe(SERVER_SANDBOX_AGENTOS_TOKEN_ID);
    expect(AGENTOS_SANDBOX_DESCRIPTOR.backend).toBe("agentos");
    expect(AGENTOS_SANDBOX_DESCRIPTOR.category).toBe("sandbox");
    expect(AGENTOS_SANDBOX_DESCRIPTOR.kind).toBe("provider");
    expect(AGENTOS_SANDBOX_DESCRIPTOR.selectionKey).toBe("sandbox");
  });

  it("is OSS: commercial === false, NOT in the commercial opt-in list, never the default (I9)", () => {
    expect(AGENTOS_SANDBOX_DESCRIPTOR.commercial).toBe(false);
    expect(isCommercialOptInBackend(AGENTOS_SANDBOX_DESCRIPTOR.backend)).toBe(false);
    expect(COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS).not.toContain("agentos");
    expect(DEFAULT_SERVER_SANDBOX_BACKEND).toBe("node:vm");
  });

  it("per-mode least-privilege needs: self-hosted none; managed = net + a BY-NAME token (NFR-002)", () => {
    expect(AGENTOS_SANDBOX_DESCRIPTOR.modes).toEqual(["self-hosted", "managed"]);
    expect(AGENTOS_SANDBOX_DESCRIPTOR.needs.selfHosted).toEqual({});
    expect(AGENTOS_SANDBOX_DESCRIPTOR.needs.managed.net.length).toBeGreaterThan(0);
    expect(AGENTOS_SANDBOX_DESCRIPTOR.needs.managed.secrets).toEqual([AGENTOS_MANAGED_TOKEN_NAME]);
  });

  it("advertises which SandboxLimits caps the kernel honors (FR-009 clarification)", () => {
    expect(AGENTOS_SANDBOX_DESCRIPTOR.honoredLimits).toEqual([
      "timeoutMs",
      "memoryMb",
      "cpuMs",
      "maxOutputBytes",
    ]);
  });
});
