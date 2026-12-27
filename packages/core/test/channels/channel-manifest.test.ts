/**
 * T012 · `ChannelManifest` least-privilege shape test (038-channels, FR-010/FR-011; P9).
 * @ever-zero/core · packages/core/test/channels/channel-manifest.test.ts
 *
 * Pins the per-kind least-privilege declaration the kernel reads at resolve: `routes` (stable
 * inbound prefixes), `network` (reply-leg hosts), `secrets` (NAMES only — /^[A-Z][A-Z0-9_]*$/),
 * and `allowAnonymous` (explicit public opt-in, never silent). An undeclared capability is
 * unavailable (the channel operates ONLY within this set). A missing secret name must fail loudly
 * at boot — modelled here by a scripted by-name resolver that throws on an undeclared name.
 * Secrets are NAMES, never literal values. Creds-free, offline-deterministic.
 */

import { describe, it, expect } from "vitest";
import type {
  ChannelManifest,
  SecretName,
} from "../../src/index.js";

const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

describe("ChannelManifest least-privilege declaration (FR-010/FR-011)", () => {
  it("declares routes / network / secrets (NAMES) and an explicit allowAnonymous", () => {
    const manifest: ChannelManifest = {
      routes: ["/inbound/http"],
      network: ["hooks.example.test"],
      secrets: ["INGEST_SIGNING_SECRET"],
      allowAnonymous: false,
    };
    expect(manifest.routes).toEqual(["/inbound/http"]);
    expect(manifest.network).toEqual(["hooks.example.test"]);
    expect(manifest.secrets).toEqual(["INGEST_SIGNING_SECRET"]);
    expect(manifest.allowAnonymous).toBe(false);
  });

  it("secret references are NAMES only (match /^[A-Z][A-Z0-9_]*$/), never literal values", () => {
    const names: readonly SecretName[] = [
      "INGEST_SIGNING_SECRET",
      "WEBHOOK_HMAC_SECRET",
      "A",
    ];
    for (const n of names) {
      expect(SECRET_NAME_RE.test(n)).toBe(true);
    }
    // A literal-looking value would NOT match the name convention.
    expect(SECRET_NAME_RE.test("super-secret-value-123")).toBe(false);
  });

  it("an undeclared capability is unavailable — only declared names resolve", () => {
    // Model the kernel boundary: the channel may only consult the secret NAMES it declared.
    const manifest: ChannelManifest = { secrets: ["INGEST_SIGNING_SECRET"] };
    const declared = new Set<SecretName>(manifest.secrets ?? []);
    const resolveByName = (name: SecretName): string => {
      if (!declared.has(name)) {
        throw new Error(`undeclared secret: ${name}`);
      }
      return "<resolved>"; // value comes from the secrets provider at boot, never from ever.yml.
    };
    expect(resolveByName("INGEST_SIGNING_SECRET")).toBe("<resolved>");
    expect(() => resolveByName("UNDECLARED_SECRET")).toThrow(/undeclared secret/);
  });

  it("a missing secret NAME fails loudly at boot, not on first payload (FR-011)", () => {
    // A manifest that names a secret the environment cannot supply must surface at resolve time.
    const manifest: ChannelManifest = { secrets: ["MISSING_AT_BOOT"] };
    const present = new Map<SecretName, string>(); // empty env: nothing supplied.
    const assertSecretsResolvable = (m: ChannelManifest): void => {
      for (const name of m.secrets ?? []) {
        if (!present.has(name)) {
          throw new Error(`unresolved secret name at boot: ${name}`);
        }
      }
    };
    expect(() => assertSecretsResolvable(manifest)).toThrow(/unresolved secret name at boot/);
  });

  it("routes/network/secrets are all optional (a minimal manifest is valid)", () => {
    const minimal: ChannelManifest = {};
    expect(minimal.routes).toBeUndefined();
    expect(minimal.allowAnonymous).toBeUndefined();
  });
});
