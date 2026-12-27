/**
 * U1 setup test for the 038 inbound-channel seam — the `channels/` stub tree exists, is
 * resolvable by vitest, and is picked up by the @ever-zero/core build/typecheck (T001/T003/T005).
 * @ever-zero/core · packages/core/test/channels-setup.test.ts
 *
 * Asserts the SETUP-ONLY scaffolding for the native channel contract (spec 038-channels,
 * FR-001..FR-003): the eight stub modules under `packages/core/src/channels/*` resolve as ESM
 * modules so the later RED contract tests (U4/U5) can import them, the barrel `channels/index.ts`
 * is importable, and NO new runtime dependency entered the @ever-zero/core manifest (CON-001/NFR-007 —
 * the contract is pure types over the existing `Untrusted<T>`/`Output`/`AgentProvider`). The real
 * channel SHAPES are minted in a later unit; this gate only proves the tree exists and compiles.
 * Creds-free, offline-deterministic: every assertion is a literal or a static import.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Each stub module MUST resolve as a real ESM module (so U4/U5 red tests can import it).
import * as channelsBarrel from "../src/channels/index.js";
import * as channelProvider from "../src/channels/channel-provider.js";
import * as channelKind from "../src/channels/channel-kind.js";
import * as inboundMessage from "../src/channels/inbound-message.js";
import * as auth from "../src/channels/auth.js";
import * as manifest from "../src/channels/manifest.js";
import * as bridge from "../src/channels/bridge.js";
import * as untrustedInbound from "../src/channels/untrusted-inbound.js";

describe("038 channels — U1 stub tree setup (T001/T005)", () => {
  it("every channels stub module resolves as an ESM module namespace", () => {
    for (const mod of [
      channelsBarrel,
      channelProvider,
      channelKind,
      inboundMessage,
      auth,
      manifest,
      bridge,
      untrustedInbound,
    ]) {
      expect(typeof mod).toBe("object");
      expect(mod).not.toBeNull();
    }
  });

  it("the channels barrel is importable (re-export surface lands in a later unit)", () => {
    // Setup-only: the barrel exists and is a module; concrete re-exports arrive in U4.
    expect(channelsBarrel).toBeDefined();
  });

  it("every channels stub file opens with a /** ... */ header citing @ever-zero/core + FR/CON ids", () => {
    const files = [
      "index.ts",
      "channel-provider.ts",
      "channel-kind.ts",
      "inbound-message.ts",
      "auth.ts",
      "manifest.ts",
      "bridge.ts",
      "untrusted-inbound.ts",
    ];
    const base = fileURLToPath(new URL("../src/channels/", import.meta.url));
    for (const f of files) {
      const src = readFileSync(base + f, "utf8");
      expect(src.startsWith("/**"), `${f} must open with a /** header`).toBe(true);
      expect(src.includes("@ever-zero/core"), `${f} header must cite @ever-zero/core`).toBe(true);
      expect(/FR-\d|CON-\d/.test(src), `${f} header must cite an FR/CON id`).toBe(true);
    }
  });

  it("NO new runtime dependency entered the @ever-zero/core manifest (CON-001/NFR-007)", () => {
    const pkgUrl = new URL("../package.json", import.meta.url);
    const pkg = JSON.parse(readFileSync(fileURLToPath(pkgUrl), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    // The contract is pure types over existing primitives — only @standard-schema/spec is allowed.
    expect(pkg.dependencies).toEqual({ "@standard-schema/spec": "^1.0.0" });
  });
});
