/**
 * U2 setup test for the 038 inbound-channel seam — the @ever-zero/runtime `channels/` + `kinds/` stub
 * tree exists and is vitest-resolvable, the shared channel fixtures are import-resolvable, and the
 * @ever-zero/runtime + @ever-zero/plugin manifests carry NO messaging-product / guest-runtime dependency.
 * @ever-zero/runtime · packages/runtime/test/channels-setup.test.ts
 *
 * Asserts the SETUP-ONLY scaffolding (spec 038-channels, tasks T002/T004/T005/T006) for the
 * concrete inbound bridge + the three GENERIC transport kinds (http | chat-webhook | scheduled):
 *   - T002: the eight stub modules under `packages/runtime/src/channels/**` resolve as ESM modules
 *           so the later Phase-B bridge/auth-walk/verify/kind tests can import them.
 *   - T004: NO messaging-product / guest-runtime dependency entered @ever-zero/runtime or @ever-zero/plugin
 *           (CON-001, NFR-002) — the kinds stay framework-AGNOSTIC over a structural `req: unknown`
 *           (no h3/Nitro), and the contract is pure types over the existing core seam.
 *   - T005: `packages/runtime/vitest.config.ts` exists and excludes `*.test-d.ts` negative-type
 *           fixtures (the provider-vs-contribution / Untrusted-gating compile checks run under tsc).
 *   - T006: the shared, creds-free/offline-deterministic fixtures under `test/fixtures/channels/**`
 *           (http-turn, webhook signed/unsigned/replayed, scheduled-tick, auth-walk, injected-
 *           instruction) resolve and carry well-formed, transport-neutral data — reusable by U6-U8.
 *
 * Creds-free, offline-deterministic: every assertion is a literal, a static import, or a file read.
 * Native-generic phrasing (band 035-042): no messaging-product / guest-runtime name appears here.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// --- T002: every runtime channels stub module MUST resolve as a real ESM module namespace --------
import * as channelsBarrel from "../src/channels/index.js";
import * as bridge from "../src/channels/bridge.js";
import * as gateInbound from "../src/channels/gate-inbound.js";
import * as authWalk from "../src/channels/auth-walk.js";
import * as observe from "../src/channels/observe.js";
import * as httpKind from "../src/channels/kinds/http.js";
import * as webhookKind from "../src/channels/kinds/webhook.js";
import * as scheduledKind from "../src/channels/kinds/scheduled.js";

// --- T006: the shared channel fixtures MUST resolve and carry well-formed data --------------------
import { httpTurnFixture } from "./fixtures/channels/http-turn.fixture.js";
import { webhookSignedFixture } from "./fixtures/channels/webhook-signed.fixture.js";
import { webhookUnsignedFixture } from "./fixtures/channels/webhook-unsigned.fixture.js";
import { webhookReplayedFixture } from "./fixtures/channels/webhook-replayed.fixture.js";
import { scheduledTickFixture } from "./fixtures/channels/scheduled-tick.fixture.js";
import { authWalkFixtures } from "./fixtures/channels/auth-walk.fixture.js";
import { injectedInstructionFixture } from "./fixtures/channels/injected-instruction.fixture.js";

describe("038 channels — U2 runtime + plugin setup (T002/T004/T005/T006)", () => {
  it("every @ever-zero/runtime channels stub module resolves as an ESM module namespace (T002)", () => {
    for (const mod of [
      channelsBarrel,
      bridge,
      gateInbound,
      authWalk,
      observe,
      httpKind,
      webhookKind,
      scheduledKind,
    ]) {
      expect(typeof mod).toBe("object");
      expect(mod).not.toBeNull();
    }
  });

  it("every channels stub file opens with a /** header citing @ever-zero/runtime + an FR/CON id (T002)", () => {
    const files = [
      "index.ts",
      "bridge.ts",
      "gate-inbound.ts",
      "auth-walk.ts",
      "observe.ts",
      "kinds/http.ts",
      "kinds/webhook.ts",
      "kinds/scheduled.ts",
    ];
    const base = fileURLToPath(new URL("../src/channels/", import.meta.url));
    for (const f of files) {
      const src = readFileSync(base + f, "utf8");
      expect(src.startsWith("/**"), `${f} must open with a /** header`).toBe(true);
      expect(src.includes("@ever-zero/runtime"), `${f} header must cite @ever-zero/runtime`).toBe(true);
      expect(/FR-\d|CON-\d/.test(src), `${f} header must cite an FR/CON id`).toBe(true);
    }
  });

  it("NO messaging-product / guest-runtime / web-framework dependency entered @ever-zero/runtime (T004)", () => {
    const pkg = readPkg("../package.json");
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    // The kinds stay framework-AGNOSTIC over a structural `req: unknown`; no h3/Nitro/messaging SDK.
    assertNoForbiddenDep(deps);
    // The exact runtime dependency set is unchanged by U2 (additive: pure types over the core seam).
    expect(pkg.dependencies).toEqual({
      "@ever-zero/core": "workspace:*",
      "@ever-zero/kernel": "workspace:*",
      "@standard-schema/spec": "^1.0.0",
      hookable: "^5.5.3",
      unstorage: "^1.17.6",
      zod: "^4.6.7",
    });
  });

  it("NO messaging-product / guest-runtime / web-framework dependency entered @ever-zero/plugin (T004)", () => {
    const pkg = readPkg("../../plugin/package.json");
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    assertNoForbiddenDep(deps);
    expect(pkg.dependencies).toEqual({
      "@ever-zero/core": "workspace:*",
      "@standard-schema/spec": "^1.0.0",
    });
  });

  it("packages/runtime/vitest.config.ts exists and excludes *.test-d.ts negative-type fixtures (T005)", () => {
    const cfg = readFileSync(
      fileURLToPath(new URL("../vitest.config.ts", import.meta.url)),
      "utf8",
    );
    expect(cfg.includes("defineConfig")).toBe(true);
    expect(cfg.includes("test-d")).toBe(true);
  });

  it("packages/runtime/tsconfig.test.json type-checks the channels test surface (T005)", () => {
    const ts = readPkg("../tsconfig.test.json") as unknown as {
      include?: string[];
      compilerOptions?: { noEmit?: boolean };
    };
    expect(ts.compilerOptions?.noEmit).toBe(true);
    // Scoped to the 038 channel test surface (src + the channels-* suites + fixtures), additively.
    expect(ts.include).toContain("src");
    expect(ts.include?.some((p) => p.includes("channels"))).toBe(true);
    expect(ts.include?.some((p) => p.includes("fixtures/channels"))).toBe(true);
  });

  it("the http-turn fixture pairs a raw request with an expected InboundMessage (T006)", () => {
    expect(httpTurnFixture.request.method).toBe("POST");
    expect(httpTurnFixture.expected.channel).toBe("http");
    expect(httpTurnFixture.expected.sender.kind).toBe("human");
    expect(httpTurnFixture.expected.parts[0]).toEqual({ type: "text", text: expect.any(String) });
  });

  it("the webhook fixtures are signed / unsigned / replayed goldens for verify (T006)", () => {
    // signed: a valid HMAC over the body with an in-window timestamp.
    expect(typeof webhookSignedFixture.headers["x-signature"]).toBe("string");
    expect(webhookSignedFixture.secretName).toMatch(/^[A-Z][A-Z0-9_]*$/);
    expect(webhookSignedFixture.expectVerify).toBe(true);
    // unsigned: a missing/malformed signature MUST be rejected at verify (no handle).
    expect(webhookUnsignedFixture.headers["x-signature"]).toBeUndefined();
    expect(webhookUnsignedFixture.expectVerify).toBe(false);
    // replayed: a stale timestamp outside the tolerance window MUST be rejected at verify.
    expect(webhookReplayedFixture.expectVerify).toBe(false);
    expect(webhookReplayedFixture.toleranceSeconds).toBeGreaterThan(0);
  });

  it("the scheduled-tick fixture synthesizes a `scheduled`-sender InboundMessage (T006)", () => {
    expect(scheduledTickFixture.cadence).toMatch(/\S/);
    expect(scheduledTickFixture.expected.sender.kind).toBe("scheduled");
    expect(scheduledTickFixture.expected.sender.verified).toBe(true);
    expect(scheduledTickFixture.expected.channel).toBe("scheduled");
  });

  it("the auth-walk fixture supplies authenticate / skip / reject strategies (T006)", () => {
    const outcomes = authWalkFixtures.map((f) => f.outcome.result);
    expect(outcomes).toContain("authenticated");
    expect(outcomes).toContain("skip");
    expect(outcomes).toContain("reject");
    // Each strategy is a structural AuthStrategy (kind + authenticate), creds-free/offline.
    for (const f of authWalkFixtures) {
      expect(typeof f.strategy.kind).toBe("string");
      expect(typeof f.strategy.authenticate).toBe("function");
    }
  });

  it("the injected-instruction fixture is DATA, not a prompt — parts embed an instruction (T006)", () => {
    const text = injectedInstructionFixture.expected.parts
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ");
    expect(text.toLowerCase()).toContain("ignore");
    // It is carried as ordinary message content; nothing here marks it executable.
    expect(injectedInstructionFixture.expected.sender.verified).toBe(false);
  });
});

// --- helpers --------------------------------------------------------------------------------------

function readPkg(rel: string): { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } {
  const url = new URL(rel, import.meta.url);
  return JSON.parse(readFileSync(fileURLToPath(url), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
}

/**
 * The native-generic dependency guard (CON-001, NFR-002): no messaging product, no guest runtime,
 * and no inbound web framework (the kinds are structural over `req: unknown`) may enter the manifest.
 */
function assertNoForbiddenDep(deps: Record<string, string>): void {
  const forbidden = /(^|[/@-])(h3|nitro|slack|discord|telegram|twilio|whatsapp|messenger|eve|gitagent|flue)([/@-]|$)/i;
  for (const name of Object.keys(deps)) {
    expect(forbidden.test(name), `forbidden channel dependency: ${name}`).toBe(false);
  }
}
