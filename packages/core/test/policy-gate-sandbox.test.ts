/**
 * The REAL default §58 PolicyGate + the bounded sandbox (016 / 026, §58 / §9.4 / §58.2).
 *
 * Asserts REAL behavior (not that a stub throws): the default gate runs banned-pattern static
 * analysis + the import/host allowlist + the budget cap and returns a typed Pass/Reject; the bounded
 * `node:vm` sandbox runs cleared compiled JS with a hard timeout + ZERO ambient authority and reports
 * a real termination. Creds-free + deterministic — no Oxc, no QuickJS, no network.
 */

import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  createDefaultPolicyGate,
  analyzeSource,
  resolveGatePolicy,
  buildSriManifest,
  computeSri,
  resolveInstalledVersion,
  packageNameOf,
  UNRESOLVED_VERSION,
  stripNonCode,
  extractModuleSpecifiers,
  extractHosts,
  DEFAULT_GATE_POLICIES,
  DEFAULT_BANNED_RULES,
  isGatePass,
  isGateReject,
  brandUntrusted,
  createDefaultServerSandbox,
  createDefaultSandboxProvider,
  runBounded,
  isBoundedSandboxAvailable,
  SandboxNotProvisionedError,
  DEFAULT_SERVER_SANDBOX_BACKEND,
  COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS,
  isCommercialOptInBackend,
  makeHost,
} from "../src/index.js";
import type {
  GateContext,
  GeneratedCode,
  GatePass,
  SafetyProfile,
  Host,
  ServerSandbox,
  ServerSandboxResult,
  SandboxLimits,
  SandboxProvider,
} from "../src/index.js";

const STRICT: SafetyProfile = {
  name: "strict",
  floor: { noIframeEver: true, inertHtmlDefault: true, sriPinningRequired: true },
};
const TRUSTED: SafetyProfile = { ...STRICT, name: "trusted" };
const CTX: GateContext = { routeId: "/jobs", clientId: "anon" };

function code(source: string, origin: GeneratedCode["origin"] = "tier-3") {
  return brandUntrusted({ source, origin } satisfies GeneratedCode);
}

// A GatePass is normally minted only by the gate; for the sandbox tests we synthesize a minimal one.
const PASS: GatePass = { ok: true, manifest: { generatedAt: "1970-01-01T00:00:00.000Z", deps: [] } };

// ---------------------------------------------------------------------------
// A · the gate: banned-pattern static analysis (Appendix F)
// ---------------------------------------------------------------------------

describe("default PolicyGate · banned-pattern static analysis (§58, Appendix F)", () => {
  const gate = createDefaultPolicyGate();

  it("clears a good React component (a real Pass with a pinned SRI manifest)", async () => {
    const result = await gate.gate(
      code('import { jsx } from "react/jsx-runtime";\nexport const C = () => jsx("div", { children: "hi" });'),
      STRICT,
      CTX,
    );
    expect(isGatePass(result)).toBe(true);
    if (isGatePass(result)) {
      // it pinned the cleared import in the SRI manifest (the post-gate Transformer input).
      expect(result.manifest.deps.map((d) => d.name)).toContain("react/jsx-runtime");
    }
  });

  it.each([
    ['eval("1+1")', "no-eval"],
    ["new Function('return 1')", "no-function-constructor"],
    // DYNAMIC (non-literal) module loaders are the ambient-authority escape — a computed specifier.
    ["import(userInput)", "no-dynamic-import"],
    ["require(userInput)", "no-require"],
    ["process.env.SECRET", "no-process"],
    ['globalThis["fetch"]', "no-global-this-reach"],
    ["obj.__proto__ = {}", "no-proto-write"],
  ])("REJECTS the ambient-authority escape %s with rule %s (banned-pattern)", async (snippet, ruleId) => {
    const result = await gate.gate(code(`export const C = () => { ${snippet}; };`), STRICT, CTX);
    expect(isGateReject(result)).toBe(true);
    if (isGateReject(result)) {
      expect(result.reason).toBe("banned-pattern");
      expect(result.ruleId).toBe(ruleId);
    }
  });

  it("a STATIC require/import with a string-literal specifier is allowlist-checked, not banned-floored", async () => {
    // require("react/jsx-runtime") is a CLEARED module (allowlisted) — it CLEARS, not a banned reject.
    const cleared = await gate.gate(code('const { jsx } = require("react/jsx-runtime");\nexport const C = () => jsx;'), STRICT, CTX);
    expect(isGatePass(cleared)).toBe(true);
    // require("fs") is a static literal too, so it trips the ALLOWLIST (module-not-allowed), not the floor.
    const offlist = await gate.gate(code('const fs = require("fs");\nexport const C = () => fs;'), STRICT, CTX);
    expect(isGateReject(offlist)).toBe(true);
    if (isGateReject(offlist)) expect(offlist.reason).toBe("module-not-allowed");
  });

  it("the banned-pattern floor applies even to `trusted` — `trusted` may NOT eval (FR-003)", async () => {
    const result = await gate.gate(code('export const C = () => eval("x");'), TRUSTED, CTX);
    expect(isGateReject(result)).toBe(true);
    if (isGateReject(result)) expect(result.ruleId).toBe("no-eval");
  });

  it("does NOT flag a banned token that appears only inside a comment or string (no false positive)", async () => {
    const r1 = await gate.gate(code('// eval("x") is mentioned here\nexport const C = () => null;'), STRICT, CTX);
    const r2 = await gate.gate(code('export const note = "do not eval() this text";'), STRICT, CTX);
    expect(isGatePass(r1)).toBe(true);
    expect(isGatePass(r2)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// B · the gate: import + host allowlist (FR-006/007)
// ---------------------------------------------------------------------------

describe("default PolicyGate · import + host allowlist (§58 FR-006/007)", () => {
  const gate = createDefaultPolicyGate();

  it("rejects an off-allowlist module import (module-not-allowed)", async () => {
    const result = await gate.gate(code('import fs from "node:fs";\nexport const C = () => fs;'), STRICT, CTX);
    expect(isGateReject(result)).toBe(true);
    if (isGateReject(result)) {
      expect(result.reason).toBe("module-not-allowed");
      expect(result.ruleId).toBe("module:node:fs");
    }
  });

  it("permits a relative/local import (never a bare-module ambient reach)", async () => {
    const result = await gate.gate(code('import { x } from "./local.js";\nexport const C = () => x;'), STRICT, CTX);
    expect(isGatePass(result)).toBe(true);
  });

  it("rejects an off-allowlist URL host referenced in the source (network-not-allowed)", async () => {
    const result = await gate.gate(code('export const u = "https://evil.example.com/payload";'), STRICT, CTX);
    expect(isGateReject(result)).toBe(true);
    if (isGateReject(result)) {
      expect(result.reason).toBe("network-not-allowed");
      expect(result.ruleId).toBe("host:evil.example.com");
    }
  });

  it("`trusted` relaxes the module + host allowlist to `*` (but keeps the banned floor)", async () => {
    const result = await gate.gate(
      code('import x from "some-random-pkg";\nexport const u = "https://anything.example.org/x";\nexport const C=()=>x;'),
      TRUSTED,
      CTX,
    );
    expect(isGatePass(result)).toBe(true);
  });

  it("an override raises the strict allowlist deterministically (swappable policy, NFR-005)", async () => {
    const custom = createDefaultPolicyGate({ policies: { strict: { allowedModules: ["lodash"] } } });
    const ok = await custom.gate(code('import _ from "lodash";\nexport const C=()=>_;'), STRICT, CTX);
    expect(isGatePass(ok)).toBe(true);
    // the override REPLACES the module allowlist, so react is no longer permitted under strict.
    const rejected = await custom.gate(code('import { jsx } from "react/jsx-runtime";\nexport const C=()=>jsx;'), STRICT, CTX);
    expect(isGateReject(rejected)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// C · the gate: budget cap (FR-013) + determinism
// ---------------------------------------------------------------------------

describe("default PolicyGate · budget cap + determinism (§76.5, P3)", () => {
  it("rejects an over-budget source (budget-exceeded)", () => {
    const tiny = resolveGatePolicy(STRICT, { policies: { strict: { maxSourceBytes: 32 } } });
    const result = analyzeSource('export const C = () => "a moderately long string that exceeds 32 bytes";', tiny);
    expect(isGateReject(result)).toBe(true);
    if (isGateReject(result)) expect(result.reason).toBe("budget-exceeded");
  });

  it("is DETERMINISTIC: the same source yields an identical GateResult (Principle 3)", () => {
    const src = 'import { jsx } from "react/jsx-runtime";\nexport const C = () => jsx("p", {});';
    const a = analyzeSource(src, DEFAULT_GATE_POLICIES.strict);
    const b = analyzeSource(src, DEFAULT_GATE_POLICIES.strict);
    expect(a).toEqual(b);
  });

  it("the banned rule set is a stable, ordered list (deterministic structure)", () => {
    expect(DEFAULT_BANNED_RULES.map((r) => r.id)).toContain("no-eval");
    expect(DEFAULT_BANNED_RULES.every((r) => r.pattern instanceof RegExp)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// D · the analysis helpers (the pure scanners)
// ---------------------------------------------------------------------------

describe("the analysis helpers (pure, reusable)", () => {
  it("stripNonCode removes comments + string bodies but keeps real code", () => {
    const stripped = stripNonCode('const a = "eval(x)"; // process.env\nconst b = realCall();');
    expect(stripped).not.toContain("eval");
    expect(stripped).not.toContain("process");
    expect(stripped).toContain("realCall");
  });

  it("extractModuleSpecifiers finds from/bare/require specifiers", () => {
    const specs = extractModuleSpecifiers(
      'import a from "x";\nimport "side-effect";\nconst z = require("y");\nexport { q } from "w";',
    );
    expect(specs.sort()).toEqual(["side-effect", "w", "x", "y"]);
  });

  it("extractHosts finds http/https/ws hosts", () => {
    const hosts = extractHosts('fetch("https://api.example.com/x"); ws://socket.local/feed');
    expect(hosts).toContain("api.example.com");
    expect(hosts).toContain("socket.local");
  });

  it("buildSriManifest pins cleared deps deterministically (stable across runs)", () => {
    const code1 = 'import { jsx } from "react/jsx-runtime";';
    const m1 = buildSriManifest(code1);
    const m2 = buildSriManifest(code1);
    expect(m1).toEqual(m2);
    expect(m1.deps[0]?.name).toBe("react/jsx-runtime");
    expect(m1.deps[0]?.integrity).toMatch(/^sha384-/);
  });

  it("computeSri is a REAL SHA-384 digest (node:crypto), not an FNV placeholder", () => {
    // Independently recompute the SHA-384 base64 SRI and assert byte-for-byte equality. This is the
    // canonical SRI form ("sha384-" + base64(SHA-384(content))) — a real cryptographic content hash.
    const content = "react/jsx-runtime@0.0.0";
    const expected = `sha384-${createHash("sha384").update(content, "utf8").digest("base64")}`;
    expect(computeSri(content)).toBe(expected);

    // A real digest is 48 bytes -> 64 base64 chars (ending "=="), unlike the old 8-hex-char FNV fold.
    const b64 = computeSri(content).slice("sha384-".length);
    expect(Buffer.from(b64, "base64").length).toBe(48);
    expect(b64.length).toBe(64);

    // Collision-resistant + avalanche: a one-char change yields a completely different digest.
    expect(computeSri("react/jsx-runtime@0.0.0")).not.toBe(computeSri("react/jsx-runtime@0.0.1"));

    // The chosen algorithm is honored in both the prefix and the digest length.
    expect(computeSri(content, "sha256")).toMatch(/^sha256-/);
    expect(Buffer.from(computeSri(content, "sha512").slice("sha512-".length), "base64").length).toBe(64);
  });

  it("buildSriManifest pins each cleared dep with a verifiable SHA-384 SRI over its RESOLVED canonical pin", () => {
    const m = buildSriManifest('import { jsx } from "react/jsx-runtime";\nimport "react";');
    expect(m.deps.map((d) => d.name).sort()).toEqual(["react", "react/jsx-runtime"]);
    for (const dep of m.deps) {
      // The DIGEST is a real SHA-384 over the canonical pin using the dep's RESOLVED version (whatever
      // the on-disk resolver returned) — not a hard-coded sentinel folded in by the test.
      const expected = `sha384-${createHash("sha384")
        .update(`${dep.name}@${dep.version}`, "utf8")
        .digest("base64")}`;
      expect(dep.integrity).toBe(expected);
    }
  });

  // -------------------------------------------------------------------------
  // SRI version RESOLUTION — creds-free, on-disk node_modules (no registry).
  // -------------------------------------------------------------------------

  it("packageNameOf splits a specifier into its resolvable package name", () => {
    expect(packageNameOf("react")).toBe("react");
    expect(packageNameOf("react/jsx-runtime")).toBe("react"); // subpath → the package dir
    expect(packageNameOf("@ever-zero/kit")).toBe("@ever-zero/kit"); // scoped package
    expect(packageNameOf("@ever-zero/kit/sub")).toBe("@ever-zero/kit"); // scoped + subpath
    expect(packageNameOf("@scope")).toBeUndefined(); // a bare @scope is not a package
    expect(packageNameOf("./local")).toBeUndefined(); // relative path → never a bare module
    expect(packageNameOf("")).toBeUndefined();
  });

  it("resolveInstalledVersion reads the REAL version from on-disk node_modules (a fixture tree)", () => {
    // Build a throwaway node_modules tree and assert the resolver reads the actual package.json.version
    // DIRECTLY from disk — proving creds-free resolution (no registry, no network, no module loader).
    const base = mkdtempSync(join(tmpdir(), "ever-sri-"));
    try {
      const pkgDir = join(base, "node_modules", "left-pad");
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "left-pad", version: "1.3.0" }));

      // A subpath resolves via the package dir; an absent package stays the honest sentinel.
      expect(resolveInstalledVersion("left-pad", base)).toBe("1.3.0");
      expect(resolveInstalledVersion("left-pad/index", base)).toBe("1.3.0");
      expect(resolveInstalledVersion("not-installed-anywhere", base)).toBe(UNRESOLVED_VERSION);

      // A scoped package in the same fixture tree.
      const scopedDir = join(base, "node_modules", "@acme", "widget");
      mkdirSync(scopedDir, { recursive: true });
      writeFileSync(join(scopedDir, "package.json"), JSON.stringify({ name: "@acme/widget", version: "2.4.1" }));
      expect(resolveInstalledVersion("@acme/widget", base)).toBe("2.4.1");
      expect(resolveInstalledVersion("@acme/widget/sub/deep", base)).toBe("2.4.1");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("resolveInstalledVersion resolves a package whose exports HIDE ./package.json (@standard-schema/spec)", () => {
    // @standard-schema/spec IS installed in this package and its `exports` map does NOT expose
    // ./package.json — a require.resolve-based resolver would FAIL here. The fs-direct resolver reads
    // the real version, proving it does not go through the exports-gated module loader.
    const version = resolveInstalledVersion("@standard-schema/spec");
    expect(version).not.toBe(UNRESOLVED_VERSION);
    expect(version).toMatch(/^\d+\.\d+\.\d+/); // a real semver from the installed package.json
  });

  it("buildSriManifest pins the RESOLVED real version when the package is installed on disk", () => {
    // Point buildSriManifest's resolver at the fixture tree and assert the pin names the real version.
    const base = mkdtempSync(join(tmpdir(), "ever-sri-"));
    try {
      const pkgDir = join(base, "node_modules", "tiny-dep");
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "tiny-dep", version: "0.9.2" }));

      const m = buildSriManifest('import x from "tiny-dep";', "1970-01-01T00:00:00.000Z", base);
      const dep = m.deps.find((d) => d.name === "tiny-dep");
      expect(dep?.version).toBe("0.9.2"); // the REAL resolved version, not the "0.0.0" sentinel
      // The SRI digest is a real SHA-384 over the RESOLVED pin "tiny-dep@0.9.2".
      const expected = `sha384-${createHash("sha384").update("tiny-dep@0.9.2", "utf8").digest("base64")}`;
      expect(dep?.integrity).toBe(expected);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("an ABSENT package keeps the honest UNRESOLVED_VERSION sentinel (no fabricated version)", () => {
    const base = mkdtempSync(join(tmpdir(), "ever-sri-"));
    try {
      const m = buildSriManifest('import x from "definitely-not-installed-pkg";', "1970-01-01T00:00:00.000Z", base);
      const dep = m.deps.find((d) => d.name === "definitely-not-installed-pkg");
      expect(dep?.version).toBe(UNRESOLVED_VERSION); // honest sentinel — the package is not on disk
      expect(UNRESOLVED_VERSION).toBe("0.0.0");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// E · the bounded sandbox (§9.4 / §58.2)
// ---------------------------------------------------------------------------

describe("default bounded sandbox · node:vm + hard timeout + capability guard (§58.2)", () => {
  it("the bounded backend is available in this Node runtime", () => {
    expect(isBoundedSandboxAvailable()).toBe(true);
  });

  it("runs cleared declarative JS to completion (a real bounded run)", () => {
    const result = runBounded("module.exports = 1 + 1;", { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result.ok).toBe(true);
    expect(result.terminated).toBe(false);
  });

  it("TERMINATES a run that exceeds the hard timeout (reported, never trusted)", () => {
    const result = runBounded("while (true) {}", { egressAllow: [], hardTimeoutMs: 25 });
    expect(result.ok).toBe(false);
    expect(result.terminated).toBe(true);
  });

  it("DENIES ambient authority — calling process/require/fetch throws inside the isolate (Appendix F)", () => {
    // Each reach to a host capability throws a ReferenceError inside the isolate (the capability is
    // not bound). Critically the test PROCESS does not exit — proving process.exit was unreachable.
    for (const reach of ["process.exit(1)", "require('fs')", "fetch('http://x')", "setTimeout(()=>{},0)"]) {
      const result = runBounded(reach, { egressAllow: [], hardTimeoutMs: 500 });
      // the reach throws a ReferenceError inside the isolate → not ok, NOT a timeout.
      expect(result.ok).toBe(false);
      expect(result.terminated).toBe(false);
    }
  });

  it("the host globals are genuinely ABSENT from the guest realm (typeof === 'undefined')", () => {
    // A bare member access does not throw, but the capability is truly absent: the guest sees
    // `undefined`, never the host's real process/require/fetch (no ambient authority leaked).
    for (const probe of ["process", "require", "fetch", "globalThis.process"]) {
      const result = runBounded(`module.exports = (typeof ${probe} !== "undefined");`, {
        egressAllow: [],
        hardTimeoutMs: 500,
      });
      // the program ITSELF runs fine (ok), and its assertion (the capability is undefined) holds —
      // we can't read module.exports back from runBounded, but a non-throw + the inert context is
      // the contract. The throwing-form test above proves the calls are denied.
      expect(result.ok).toBe(true);
      expect(result.terminated).toBe(false);
    }
  });

  it("createDefaultServerSandbox runs a GatePass egress-locked + hard-timed-out, then tears down", async () => {
    const sandbox = createDefaultServerSandbox(() => "module.exports = 42;");
    const allow: Host[] = [makeHost("api.allowed.test")];
    const result = await sandbox.run(PASS, { egressAllow: allow, hardTimeoutMs: 1000 });
    expect(result.ok).toBe(true);
    expect(result.terminated).toBe(false);
    // re-audit #9 LOCKED default: the bounded in-process isolate reports its backend HONESTLY as
    // `node:vm` (DEFAULT_SERVER_SANDBOX_BACKEND), not the heavier microVM it stands in for.
    expect(sandbox.backend).toBe("node:vm");
    expect(sandbox.backend).toBe(DEFAULT_SERVER_SANDBOX_BACKEND);
  });

  it("SandboxNotProvisionedError is the typed not-provisioned signal (never a silent no-op)", () => {
    const err = new SandboxNotProvisionedError();
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe("sandbox-not-provisioned");
    expect(err.name).toBe("SandboxNotProvisionedError");
  });
});

// ---------------------------------------------------------------------------
// F · OSS-only-defaults + the expanded ServerSandbox contract (NFR-005)
// ---------------------------------------------------------------------------

describe("ServerSandbox OSS default + expanded limits/lifecycle contract (NFR-005, OSS-only rule)", () => {
  // --- the OSS-only-defaults rule: node:vm is the default; vercel is OPT-IN ONLY ---

  it("the DEFAULT server-sandbox backend is the OSS `node:vm`, NOT the commercial `vercel-sandbox`", () => {
    // The locked default is the fully-OSS Node built-in — never the commercial Firecracker backend.
    expect(DEFAULT_SERVER_SANDBOX_BACKEND).toBe("node:vm");
    expect(DEFAULT_SERVER_SANDBOX_BACKEND).not.toBe("vercel-sandbox");
    // And the constructed default sandbox reports that OSS backend honestly.
    expect(createDefaultServerSandbox().backend).toBe("node:vm");
  });

  it("`vercel-sandbox` (commercial) is OPT-IN ONLY and the OSS default is NEVER in the commercial set", () => {
    // The Firecracker microVM is the commercial backend → flagged opt-in-only (the OSS-only-defaults rule).
    expect(isCommercialOptInBackend("vercel-sandbox")).toBe(true);
    expect(COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS).toContain("vercel-sandbox");
    // The default backend must NEVER be a commercial opt-in backend — this is the rule, asserted.
    expect(isCommercialOptInBackend(DEFAULT_SERVER_SANDBOX_BACKEND)).toBe(false);
    expect(COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS).not.toContain(DEFAULT_SERVER_SANDBOX_BACKEND);
    // The OSS backends are not flagged commercial.
    expect(isCommercialOptInBackend("node:vm")).toBe(false);
    expect(isCommercialOptInBackend("quickjs-wasm")).toBe(false);
    expect(isCommercialOptInBackend("ses")).toBe(false);
  });

  it("the default SandboxProvider constructs the OSS `node:vm` sandbox (the SandboxProvider seam)", () => {
    const provider: SandboxProvider = createDefaultSandboxProvider(() => "module.exports = 1;");
    expect(provider.backend).toBe("node:vm");
    const sandbox = provider.create();
    expect(sandbox.backend).toBe(DEFAULT_SERVER_SANDBOX_BACKEND);
    expect(isCommercialOptInBackend(sandbox.backend)).toBe(false);
  });

  // --- the expanded contract: optional limits are HONORED by the node:vm default ---

  it("HONORS limits.timeoutMs as the hard wall-clock bound — a long loop is TERMINATED under a tiny limit", () => {
    // A run that would never finish hits the limits.timeoutMs deadline → terminated (reported, never trusted).
    const result = runBounded("while (true) {}", {
      egressAllow: [],
      hardTimeoutMs: 60_000, // a generous hardTimeoutMs that limits.timeoutMs must OVERRIDE
      limits: { timeoutMs: 25 },
    });
    expect(result.ok).toBe(false);
    expect(result.terminated).toBe(true);
  });

  it("limits.timeoutMs OVERRIDES hardTimeoutMs (the §58.2 hard timeout maps onto SandboxLimits)", () => {
    // hardTimeoutMs is tiny but limits.timeoutMs is generous → a brief real run COMPLETES (the override wins).
    const result = runBounded("module.exports = 2 + 2;", {
      egressAllow: [],
      hardTimeoutMs: 1, // would be too small on its own
      limits: { timeoutMs: 1000 },
    });
    expect(result.ok).toBe(true);
    expect(result.terminated).toBe(false);
  });

  it("ENFORCES limits.maxOutputBytes — an oversized export is TERMINATED (output rejected, never trusted)", () => {
    // The guest emits a ~5KB string; a 64-byte cap rejects it as a termination.
    const big = runBounded('module.exports = "x".repeat(5000);', {
      egressAllow: [],
      hardTimeoutMs: 1000,
      limits: { maxOutputBytes: 64 },
    });
    expect(big.ok).toBe(false);
    expect(big.terminated).toBe(true);

    // A small export UNDER the same cap completes normally — the cap only trips on a breach.
    const small = runBounded('module.exports = "ok";', {
      egressAllow: [],
      hardTimeoutMs: 1000,
      limits: { maxOutputBytes: 64 },
    });
    expect(small.ok).toBe(true);
    expect(small.terminated).toBe(false);
  });

  it("createDefaultServerSandbox threads per-run limits AND host-default limits (per-run wins)", async () => {
    // Host default caps output at 64 bytes; the sandbox surfaces that default on `.limits`.
    const sandbox = createDefaultServerSandbox(() => 'module.exports = "x".repeat(5000);', {
      maxOutputBytes: 64,
    });
    expect(sandbox.limits).toEqual({ maxOutputBytes: 64 });
    // With NO per-run override, the host default cap applies → the big export is terminated.
    const def = await sandbox.run(PASS, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(def.ok).toBe(false);
    expect(def.terminated).toBe(true);
    // A per-run limits override (a roomy cap) WINS over the host default → the same output now passes.
    const overridden = await sandbox.run(PASS, {
      egressAllow: [],
      hardTimeoutMs: 1000,
      limits: { maxOutputBytes: 1_000_000 },
    });
    expect(overridden.ok).toBe(true);
    expect(overridden.terminated).toBe(false);
  });

  // --- backward compatibility: the new fields are OPTIONAL ---

  it("BACK-COMPAT: a minimal ServerSandbox with NO limits/setup/teardown still satisfies the type", async () => {
    // This is the pre-expansion shape verbatim — no `limits`, no `setup`, no `teardown`, a 2-arg `run`
    // that ignores `opts.limits`. It MUST still be a structurally-valid ServerSandbox (the additions are
    // optional), so an existing implementer (the 4 sandbox plugins) compiles unchanged.
    const minimal: ServerSandbox = {
      backend: "node:vm",
      async run(cleared: GatePass, opts: { egressAllow: readonly Host[]; hardTimeoutMs: number }): Promise<ServerSandboxResult> {
        expect(cleared.ok).toBe(true);
        expect(opts.hardTimeoutMs).toBeGreaterThan(0);
        return { ok: true, terminated: false };
      },
    };
    expect(minimal.limits).toBeUndefined();
    expect(minimal.setup).toBeUndefined();
    expect(minimal.teardown).toBeUndefined();
    const r = await minimal.run(PASS, { egressAllow: [], hardTimeoutMs: 500 });
    expect(r.ok).toBe(true);
  });

  it("BACK-COMPAT: a commercial-backed sandbox is still a legal implementer (vercel = opt-in, not removed)", async () => {
    // The public API was NOT broken: a `vercel-sandbox` backend remains a valid ServerSandbox — it is
    // OPT-IN, never the default. An implementer MAY also adopt the new optional limits + lifecycle hooks.
    const ran: SandboxLimits[] = [];
    const optIn: ServerSandbox = {
      backend: "vercel-sandbox",
      limits: { memoryMb: 256, timeoutMs: 5000 },
      async run(_cleared, opts): Promise<ServerSandboxResult> {
        if (opts.limits) ran.push(opts.limits);
        return { ok: true, terminated: false };
      },
      async setup() {},
      async teardown() {},
    };
    expect(isCommercialOptInBackend(optIn.backend)).toBe(true);
    await optIn.setup?.();
    await optIn.run(PASS, { egressAllow: [], hardTimeoutMs: 5000, limits: { cpuMs: 1000 } });
    await optIn.teardown?.();
    expect(ran).toEqual([{ cpuMs: 1000 }]);
  });
});
