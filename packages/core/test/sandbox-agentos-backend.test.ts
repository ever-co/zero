/**
 * 054-server-sandbox-providers — the `'agentos'` union member + the OSS-only-defaults flag
 * (T005; FR-007, NFR-003; contract sandbox-provider-seam I5).
 *
 * `'agentos'` is an OSS (Apache-2.0) opt-in backend: assignable to the OPEN `ServerSandboxBackend`
 * union, NOT a member of `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`, and NEVER the default —
 * `DEFAULT_SERVER_SANDBOX_BACKEND` stays the LOCKED `'node:vm'` (OSS-only-defaults). The commercial guard keeps flagging `'vercel-sandbox'` as opt-in-only.
 */

import { describe, it, expect } from "vitest";
import {
  COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS,
  DEFAULT_SERVER_SANDBOX_BACKEND,
  isCommercialOptInBackend,
} from "../src/index.js";
import type { ServerSandboxBackend } from "../src/index.js";

describe("054 — the 'agentos' backend union member (FR-007)", () => {
  it("'agentos' is assignable to ServerSandboxBackend (a NAMED member, not just the open tail)", () => {
    // Compile-time: the literal assigns to the union.
    const backend: ServerSandboxBackend = "agentos";
    expect(backend).toBe("agentos");
  });

  it("isCommercialOptInBackend('agentos') === false — AgentOS is OSS (Apache-2.0), never commercial", () => {
    expect(isCommercialOptInBackend("agentos")).toBe(false);
    expect(COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS).not.toContain("agentos");
  });

  it("the commercial guard is unchanged: 'vercel-sandbox' stays opt-in-only, 'node:vm' stays OSS", () => {
    expect(isCommercialOptInBackend("vercel-sandbox")).toBe(true);
    expect(isCommercialOptInBackend("node:vm")).toBe(false);
  });

  it("DEFAULT_SERVER_SANDBOX_BACKEND stays the LOCKED 'node:vm' (NFR-003 — adding 'agentos' never widens the default)", () => {
    expect(DEFAULT_SERVER_SANDBOX_BACKEND).toBe("node:vm");
    // The default is NEVER a commercial opt-in member (the resolver/test assertion the seam promises).
    expect(isCommercialOptInBackend(DEFAULT_SERVER_SANDBOX_BACKEND)).toBe(false);
  });
});
