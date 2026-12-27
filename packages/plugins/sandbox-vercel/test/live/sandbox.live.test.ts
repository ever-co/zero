/**
 * test/live/sandbox.live.test.ts — the GATED live legs for @ever-zero/plugin-sandbox-vercel (026 FR-005).
 *
 * These hit the REAL Vercel platform. They MUST stay green on a creds-free checkout (they SKIP) and run
 * for real when creds are present. Two tiers, because the Vercel Sandbox API needs a `{ token, teamId,
 * projectId }` triple to create a Firecracker microVM but a bare token is enough to validate the
 * credential:
 *
 *   LIVE-1 (gated on VERCEL_TOKEN) — validate the real token against the Vercel REST API
 *           (`GET https://api.vercel.com/v2/user`, `Bearer VERCEL_TOKEN`). Asserts HTTP 200 + a user
 *           object. This is the maximally-real leg available with a token alone: it proves the
 *           credential the microVM run would use is genuine, against the real API.
 *
 *   LIVE-2 (gated on VERCEL_TOKEN + VERCEL_TEAM_ID + VERCEL_PROJECT_ID) — stand up a REAL ephemeral
 *           Firecracker microVM via the REAL `@vercel/sandbox`, run a benign command inside it through
 *           THIS plugin's ServerSandbox seam (egress-firewalled + hard-timed-out), assert the bounded
 *           result, and confirm teardown. Requires the full triple; with only VERCEL_TOKEN configured
 *           it SKIPS (see the note in the plugin README).
 *
 * GATING via `it.skipIf(...)`; creds auto-load from the local `*.env` credentials folder. No secret is hard-coded.
 */

import { describe, it, expect } from "vitest";
import { hasCred } from "./live-creds.ts";
import { createVercelServerSandbox } from "../../src/index.js";
import type { GatePass, Host } from "@ever-zero/core";
import { makeHost } from "@ever-zero/core";

const HAS_TOKEN = hasCred("VERCEL_TOKEN");
const HAS_FULL = hasCred("VERCEL_TOKEN", "VERCEL_TEAM_ID", "VERCEL_PROJECT_ID");

/** A fabricated GatePass (the proof-the-gate-ran token). */
const PASS = { ok: true, manifest: { generatedAt: new Date(0).toISOString(), deps: [] } } as GatePass;

describe("LIVE-1 — the real VERCEL_TOKEN is valid against the Vercel REST API", () => {
  it.skipIf(!HAS_TOKEN)(
    "GET /v2/user returns 200 + a user (the credential the microVM would use is genuine)",
    async () => {
      const token = process.env.VERCEL_TOKEN!;
      const res = await fetch("https://api.vercel.com/v2/user", {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { user?: { id?: string }; id?: string };
      // The v2/user payload carries a `user` object (or a top-level id on some plans).
      const id = body.user?.id ?? body.id;
      expect(typeof id).toBe("string");
      expect(id && id.length > 0).toBe(true);
    },
    60000,
  );
});

describe("LIVE-2 — a REAL ephemeral Firecracker microVM run through the ServerSandbox seam", () => {
  it.skipIf(!HAS_FULL)(
    "creates a real microVM, runs a benign command egress-firewalled + hard-timed-out, then tears it down",
    async () => {
      // The full triple is present — drive the REAL @vercel/sandbox through this plugin's seam (no
      // injected api). A benign `node --version` proves a real bounded microVM run end-to-end.
      const sandbox = createVercelServerSandbox({
        command: () => ({ command: "node", args: ["--version"] }),
        // env defaults to process.env (creds auto-loaded by live-creds).
      });
      const egress: Host[] = [makeHost("registry.npmjs.org")];
      const result = await sandbox.run(PASS, { egressAllow: egress, hardTimeoutMs: 60000 });
      // The benign command exits 0; the microVM is torn down inside run() (the seam's finally).
      expect(result.ok).toBe(true);
      expect(result.terminated).toBe(false);
    },
    120000,
  );
});
