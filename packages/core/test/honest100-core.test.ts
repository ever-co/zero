/**
 * @ever-zero/core · branch-coverage closure. Drives the last REAL uncovered logic branches across
 * core with deterministic, creds-free inputs — every assertion checks genuine observable behavior:
 *   - decode/grammar.ts: enum (1 vs many) / anyOf / type-union / null / unconstrained, and the
 *     optional-only / closed-empty / open-generic object lowerings;
 *   - onramp/dotever.ts: each `SeedSource` description arm (prompt±intent / docs / blank);
 *   - instructions/agents-md.ts: an UNTERMINATED agent fence (sticky opt-in) → a fenced section;
 *   - onramp/layout/precedence.ts: a concept with NO `.ever/` default + no candidates → default-empty;
 *   - onramp/layout/agent-layout-recognition.ts: the resolver's least-privilege capability constant;
 *   - runtime/native-runtime.ts: attach/teardown idempotent no-ops + requestFacet byte-identity;
 *   - agentic/loop.ts: stableStringify over a PLAIN OBJECT (sorted-key canonicalization);
 *   - policy/gate-default.ts: stripNonCode/stripComments over block-comments + escaped quotes; the
 *     REAL on-disk version resolver + SRI manifest over an installed package;
 *   - policy/sandbox-default.ts: the bounded node:vm isolate — a guest throw, the controlled require
 *     (cleared shim + un-cleared throw), an un-serializable export, and the provider/sandbox factories.
 */

import { describe, it, expect } from "vitest";

// --- decode/grammar.ts ------------------------------------------------------
import { jsonSchemaToGbnf } from "../src/decode/grammar.js";

// --- onramp ------------------------------------------------------------------
import { planDotEverSkeleton } from "../src/onramp/dotever.js";
import type { SeedSource } from "../src/onramp/contract.js";
import { decideConcept } from "../src/onramp/layout/precedence.js";
import { layoutResolverCapability } from "../src/onramp/layout/agent-layout-recognition.js";

// --- instructions ------------------------------------------------------------
import { parseAgentsDocument } from "../src/instructions/agents-md.js";
import { AGENT_FENCE_OPEN } from "../src/instructions/contract.js";

// --- runtime -----------------------------------------------------------------
import { createNativeRuntime } from "../src/runtime/native-runtime.js";
import { makeFakeAgent } from "./fakes.js";

// --- agentic -----------------------------------------------------------------
import { toolIoDigest } from "../src/agentic/loop.js";

// --- policy/gate-default.ts --------------------------------------------------
import {
  stripNonCode,
  stripComments,
  packageNameOf,
  resolveInstalledVersion,
  buildSriManifest,
} from "../src/policy/gate-default.js";

// --- policy/sandbox-default.ts -----------------------------------------------
import {
  runBounded,
  createDefaultServerSandbox,
  createDefaultSandboxProvider,
  isBoundedSandboxAvailable,
} from "../src/policy/sandbox-default.js";

describe("grammar.ts — lowerNode alternation + object lowerings", () => {
  it("a SINGLE-member enum lowers to a bare literal; a MULTI-member enum to an alternation", () => {
    const one = jsonSchemaToGbnf({ enum: ["only"] });
    expect(one).toContain('"\\"only\\""');
    const many = jsonSchemaToGbnf({ enum: ["a", "b"] });
    // a multi-member enum is parenthesised alternation
    expect(many).toMatch(/\(.*\|.*\)/);
  });

  it("anyOf lowers to an alternation across branch grammars", () => {
    const gbnf = jsonSchemaToGbnf({ anyOf: [{ type: "string" }, { type: "number" }] });
    expect(gbnf).toContain("string");
    expect(gbnf).toContain("number");
    expect(gbnf).toMatch(/\(string \| number\)|\(number \| string\)/);
  });

  it("a type UNION lowers to an alternation across each typed sub-grammar", () => {
    const gbnf = jsonSchemaToGbnf({ type: ["string", "null"] });
    expect(gbnf).toContain("string");
    expect(gbnf).toContain("null");
  });

  it("type:null lowers to the null primitive; an unconstrained node lowers to value", () => {
    expect(jsonSchemaToGbnf({ type: "null" })).toMatch(/root ::= ws null/);
    expect(jsonSchemaToGbnf({})).toMatch(/root ::= ws value/);
  });

  it("an OPEN object with only OPTIONAL props lowers to an optional member list", () => {
    const gbnf = jsonSchemaToGbnf({ type: "object", properties: { a: { type: "string" } } });
    // optional-only object → a `( (...) ( "," ws (...) )* )?` member list
    expect(gbnf).toContain('"{"');
    expect(gbnf).toMatch(/\)\?/);
  });

  it("a CLOSED object with no declared properties lowers to the empty-object production", () => {
    const gbnf = jsonSchemaToGbnf({ type: "object", additionalProperties: false });
    expect(gbnf).toMatch(/"\{" ws "\}"/);
  });

  it("an OPEN object with no declared properties permits an arbitrary string:value member list", () => {
    // `{ type: "object" }` is open with no declared keys: lowerObject emits an obj-N rule whose only
    // members are the arbitrary `string : value` pair (the generic-primitive `return "object"` arm is
    // defensively unreachable — an open object ALWAYS pushes that arbitrary member into optionalAlts).
    const gbnf = jsonSchemaToGbnf({ type: "object" });
    expect(gbnf).toMatch(/obj-\d+ ::= "\{" ws/);
    expect(gbnf).toContain('string ws ":" ws value');
  });
});

describe("dotever.ts — seedDescription arms (FR-005/006/007)", () => {
  const base = { name: "Acme", gitHost: "GITHUB_TOKEN", modelServing: "hosted" as const };
  function instructionsOf(seed: SeedSource): string {
    const files = planDotEverSkeleton({ ...base, seed });
    return files.find((f) => f.path === ".ever/instructions.md")!.contents;
  }
  it("prompt WITH intent quotes the intent", () => {
    expect(instructionsOf({ kind: "prompt", intent: "a careers site" })).toContain(
      'seeded from a prompt: "a careers site"',
    );
  });
  it("prompt WITHOUT intent uses the to-be-taught phrasing", () => {
    expect(instructionsOf({ kind: "prompt" })).toContain("seeded from a prompt (intent to be taught)");
  });
  it("docs seed names the folder", () => {
    expect(instructionsOf({ kind: "docs", folder: "./content" })).toContain(
      "seeded from a folder of docs: ./content",
    );
  });
  it("blank seed uses the ready-to-be-taught phrasing", () => {
    expect(instructionsOf({ kind: "blank" })).toContain("started blank — ready to be taught");
  });
});

describe("agents-md.ts — an UNTERMINATED agent fence is a sticky agent region", () => {
  it("an opened-but-never-closed fence with a body yields a fenced agent section", () => {
    const content = ["# Title", "", AGENT_FENCE_OPEN, "do the thing", "still inside the fence"].join("\n");
    const doc = parseAgentsDocument("AGENTS.md", content);
    expect(doc.hasAgentSections).toBe(true);
    const fenced = doc.sections.find((s) => s.routedBy === "fenced-marker");
    expect(fenced).toBeDefined();
    expect(fenced!.body).toContain("do the thing");
    expect(fenced!.route).toBe("agent");
  });
});

describe("precedence.ts — a concept with no default + no candidates resolves to default-empty", () => {
  it("decideConcept('channels', root, []) → chosen 'default-empty', no locations", () => {
    // `channels` has no native `.ever/` default path (roadmap), so with zero candidates the binding
    // is undefined and the decision is the empty greenfield default.
    const decision = decideConcept("channels", "/repo", []);
    expect(decision.chosen).toBe("default-empty");
    expect(decision.locations).toHaveLength(0);
    expect(decision.considered).toHaveLength(0);
    expect(decision.concept).toBe("channels");
  });
});

describe("agent-layout-recognition.ts — the resolver least-privilege capability (P9)", () => {
  it("is read-only over the entire root and grants no write/network/secret", () => {
    expect(layoutResolverCapability.filesystem.read).toEqual(["<root>/**"]);
    expect(layoutResolverCapability.filesystem.write).toEqual([]);
    expect(layoutResolverCapability.network).toEqual([]);
    expect(layoutResolverCapability.secrets).toEqual([]);
  });
});

describe("native-runtime.ts — idempotent lifecycle + byte-identical hot path", () => {
  it("boot/attach/teardown are safe no-ops and requestFacet returns the EXACT agent", async () => {
    const agent = makeFakeAgent("native");
    const rt = createNativeRuntime(agent);
    const handle = await rt.boot({ options: {}, secret: () => undefined });
    // attach + teardown are idempotent no-ops (resolve without throwing).
    await expect(rt.attach(handle)).resolves.toBeUndefined();
    await expect(rt.teardown(handle)).resolves.toBeUndefined();
    // called twice → still safe (NFR-008).
    await expect(rt.teardown(handle)).resolves.toBeUndefined();
    expect(rt.requestFacet(handle)).toBe(agent);
  });
});

describe("loop.ts — stableStringify canonicalizes plain-object key order", () => {
  it("two tool calls whose object I/O differs only in key order share a digest", () => {
    const a = toolIoDigest([{ name: "t", input: { x: 1, y: 2 }, output: { a: 3, b: 4 } }]);
    const b = toolIoDigest([{ name: "t", input: { y: 2, x: 1 }, output: { b: 4, a: 3 } }]);
    expect(a).toBe(b);
    // a different VALUE still re-keys.
    const c = toolIoDigest([{ name: "t", input: { x: 1, y: 9 }, output: { a: 3, b: 4 } }]);
    expect(c).not.toBe(a);
  });
});

describe("gate-default.ts — comment/string stripping + on-disk version pin", () => {
  it("stripNonCode removes block comments and string/template bodies (with escapes)", () => {
    const src = 'const a = 1; /* block\nspanning */ const s = "he\\"llo"; const t = `x`;';
    const stripped = stripNonCode(src);
    expect(stripped).toContain("const a = 1;");
    expect(stripped).not.toContain("block");
    expect(stripped).not.toContain("hello");
    expect(stripped).not.toContain("`x`");
  });

  it("stripComments preserves string literals (incl. escaped quotes) but drops block comments", () => {
    const src = 'import x from "pkg"; /* c */ const s = "a\\"b";';
    const out = stripComments(src);
    expect(out).toContain('"pkg"'); // specifier contents preserved
    expect(out).not.toContain("/* c */");
    expect(out).toContain('"a\\"b"'); // escaped quote preserved verbatim
  });

  it("packageNameOf splits scoped/unscoped specifiers and rejects relative paths", () => {
    expect(packageNameOf("react/jsx-runtime")).toBe("react");
    expect(packageNameOf("@ever-zero/kit/foo")).toBe("@ever-zero/kit");
    expect(packageNameOf("./local")).toBeUndefined();
    expect(packageNameOf("@scope")).toBeUndefined();
  });

  it("resolveInstalledVersion reads a REAL version from the on-disk node_modules", () => {
    // vitest is genuinely installed in this workspace — resolve its real version off disk.
    const v = resolveInstalledVersion("vitest");
    expect(v).toMatch(/^\d+\.\d+\.\d+/);
    // a package that is not installed anywhere keeps the honest UNRESOLVED_VERSION sentinel ("0.0.0"),
    // never a fabricated version.
    const missing = resolveInstalledVersion("this-package-does-not-exist-zzz");
    expect(missing).toBe("0.0.0");
    // a NON-bare specifier (a relative path) is never a resolvable package → sentinel via packageNameOf.
    expect(resolveInstalledVersion("./relative")).toBe("0.0.0");
  });

  it("buildSriManifest pins each cleared import with a real sha384 SRI over name@version", () => {
    const code = 'import { describe } from "vitest";\nimport x from "./local.js";';
    const manifest = buildSriManifest(code);
    expect(Array.isArray(manifest.deps)).toBe(true);
    const vitestDep = manifest.deps.find((d) => d.name === "vitest");
    expect(vitestDep).toBeDefined();
    expect(vitestDep!.integrity).toMatch(/^sha384-/);
    expect(vitestDep!.version).toMatch(/^\d+\.\d+\.\d+/);
    // relative imports are NOT pinned (not bare modules).
    expect(manifest.deps.some((d) => d.name === "./local.js")).toBe(false);
  });
});

describe("sandbox-default.ts — the bounded node:vm isolate (OSS default)", () => {
  it("node:vm is available in this runtime", () => {
    expect(isBoundedSandboxAvailable()).toBe(true);
  });

  it("a guest THROW is a failed-but-not-terminated run (reported, never trusted)", () => {
    const r = runBounded("throw new Error('boom')", { egressAllow: [], hardTimeoutMs: 1000 });
    expect(r.ok).toBe(false);
    expect(r.terminated).toBe(false);
  });

  it("the controlled require returns a cleared shim and THROWS for an un-cleared specifier", () => {
    // cleared shim path: the guest reads the inert stand-in and exports it.
    const ok = runBounded("module.exports = require('shim').value;", {
      egressAllow: [],
      hardTimeoutMs: 1000,
      moduleShims: { shim: { value: 42 } },
    });
    expect(ok.ok).toBe(true);

    // un-cleared specifier path: the controlled require throws → a failed run.
    const denied = runBounded("module.exports = require('not-cleared');", {
      egressAllow: [],
      hardTimeoutMs: 1000,
      moduleShims: { shim: {} },
    });
    expect(denied.ok).toBe(false);
    expect(denied.terminated).toBe(false);
  });

  it("an over-cap export is a TERMINATION (the export byte cap is honored)", () => {
    const r = runBounded('module.exports = "x".repeat(100);', {
      egressAllow: [],
      hardTimeoutMs: 1000,
      limits: { maxOutputBytes: 10 },
    });
    expect(r.ok).toBe(false);
    expect(r.terminated).toBe(true);
  });

  it("an un-serializable (cyclic) export falls back to String() for the byte count (no throw)", () => {
    // a cyclic export cannot JSON.stringify — exportByteLength must catch + fall back, not throw.
    const r = runBounded(
      "const o = {}; o.self = o; module.exports = o;",
      { egressAllow: [], hardTimeoutMs: 1000, limits: { maxOutputBytes: 1024 } },
    );
    // it ran (the cyclic byte count fell back to String(...) ~ "[object Object]", under the cap).
    expect(r.ok).toBe(true);
  });

  it("createDefaultServerSandbox + provider build a node:vm sandbox that runs cleared JS", async () => {
    const sandbox = createDefaultServerSandbox(() => "module.exports = 1;");
    expect(sandbox.backend).toBe("node:vm");
    const pass = { manifest: { generatedAt: "1970-01-01T00:00:00.000Z", deps: [] } } as never;
    const result = await sandbox.run(pass, { egressAllow: [], hardTimeoutMs: 1000 });
    expect(result.ok).toBe(true);

    const provider = createDefaultSandboxProvider(() => "");
    expect(provider.backend).toBe("node:vm");
    const made = provider.create();
    expect(made.backend).toBe("node:vm");
  });
});
