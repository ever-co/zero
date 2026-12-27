/**
 * E-F45b · THE HOST AGENT-MANIFEST COMPATIBILITY BRIDGE, end-to-end through the REAL host edge + the
 * REAL kernel boot (045 T039 · the external-agent compatibility bridge). This is the INTEGRATED
 * cross-package witness `apps/e2e` lacked for the BRIDGE leg: the prior proofs are the plugin-layer
 * unit tests (`packages/plugins/plugin-opengap/test/*`, calling the recognizer functions DIRECTLY) and
 * the HOST unit test (`apps/cli/test/config-manifest-bridge.test.ts`), which drives `applyManifestBridge`
 * with a SCRIPTED FAKE loader + a fake bridge module (NO disk, NO real plugin, NO kernel boot). NOTHING
 * drove the whole real flow:
 *
 *   an external agent manifest in a repo on DISK
 *     → the REAL `@ever-zero/plugin-opengap` `readManifest` + `bridgeSelection` recognize it (real fs I/O)
 *     → the REAL host `applyManifestBridge` resolves the opt-in `extensions:` token through the REAL
 *       `@ever-zero/catalog` table to a real package, loads it, and folds its recognized selection fragment
 *       BY NAME into the `DeclarativeSelection`
 *     → the bridged `DeclarativeSelection` is handed to the REAL `bootFromPlugins`, and the bridged
 *       secret NAME (P9) takes effect: it surfaces into the kernel's applicability config
 *       (`Selection.toApplyConfig`), gating a selection-driven plugin's `apply` predicate ON, so its
 *       provider/contribution binds — proving the bridged fragment reached the kernel selection.
 *
 * Drives REAL product code end-to-end (NO mock of the unit under build):
 *   - the REAL `@ever-zero/plugin-opengap` `readManifest`/`bridgeSelection` over a REAL on-disk `agent.yaml`;
 *   - the REAL `@ever-zero/catalog` `resolveCatalogPackage` (DATA: `opengap` → `@ever-zero/plugin-opengap`);
 *   - the REAL host edge `applyManifestBridge` (apps/cli/src/config/manifest-bridge.ts);
 *   - the REAL `@ever-zero/kernel` `bootFromPlugins` + `Selection.toApplyConfig` applicability seeding.
 * The ONLY injected seam is the package LOADER (the host's runtime dynamic-import edge), which is
 * injectable BY DESIGN so the suite stays creds-free + offline-deterministic — exactly as the unit test
 * does, but here it returns the REAL plugin module (and, for the secret-contribution leg, a real bridge
 * module reading a REAL on-disk manifest). No network, no model, no secret VALUE in config.
 *
 * As-built note pinned by this suite: the host
 * `applyManifestBridge` folds ONLY the fragment's `secrets` (BY NAME) into the returned
 * `DeclarativeSelection`; the fragment's advisory `model`/`runtime` facts are NOT folded (the kernel
 * `DeclarativeSelection` has no slot for them). The real `@ever-zero/plugin-opengap` `bridgeSelection`
 * declares no secrets today (`agent.yaml` carries none → `secrets: {}`), so bridging the REAL plugin is
 * an HONEST NO-OP for the selection — this suite asserts that exact as-built shape, then proves the
 * SECRET-CONTRIBUTION path end-to-end with a bridge module that DOES contribute a secret by name.
 *
 * Grounding: docs/specs/045-opengap-recognition (FR-015/FR-016/FR-018, T039; Principle 1, Principle 9).
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootFromPlugins, Selection, type DeclarativeSelection } from "@ever-zero/kernel";
import { AgentProviderRef, makeOutput, type AgentProvider, type Delta, type Output, type PlanNode, type StandardSchema } from "@ever-zero/core";
import { definePlugin, ObservabilityPoint, type EverPlugin } from "@ever-zero/plugin";

// The REAL host edge under test (045 T039) — imported by SOURCE path (the E-F12/E-F48 convention) so
// this app's tree need not re-export the CLI's internal config module.
import {
  applyManifestBridge,
  type ManifestBridgeModule,
  type ManifestPackageLoader,
} from "../../../apps/cli/src/config/manifest-bridge.js";

// The REAL catalog table (DATA) — the host resolves the opt-in `extensions:` token to a package here.
import { resolveCatalogPackage } from "../../../packages/plugins/catalog/src/resolve.js";

// The REAL OpenGap recognizer functions — the plugin's PURE bridge surface the host consumes (FR-015).
import { readManifest, bridgeSelection } from "@ever-zero/plugin-opengap";

// ---------------------------------------------------------------------------
// A real on-disk `agent.yaml` — the canonical external-agent manifest the standard declares. The real
// `readManifest` reads it through `node:fs/promises`; the real `bridgeSelection` projects its facts.
// ---------------------------------------------------------------------------

const AGENT_YAML = [
  "name: triage-analyst",
  "version: 1.2.0",
  "description: Sort the inbox by urgency and never invent a ticket.",
  "model:",
  "  preferred: anthropic/claude-sonnet-4-6",
  "  fallback:",
  "    - openai/gpt-4o-mini",
  "  constraints:",
  "    temperature: 0.2",
  "    max_tokens: 2048",
  "runtime:",
  "  max_turns: 6",
  "  timeout: 30",
  "",
].join("\n");

let repoRoot: string;
let emptyRoot: string;

beforeAll(() => {
  repoRoot = mkdtempSync(join(tmpdir(), "e-f45b-repo-"));
  emptyRoot = mkdtempSync(join(tmpdir(), "e-f45b-empty-"));
  writeFileSync(join(repoRoot, "agent.yaml"), AGENT_YAML, "utf8");
  // `emptyRoot` deliberately has NO agent.yaml (the not-a-manifest-repo path).
});

afterAll(() => {
  rmSync(repoRoot, { recursive: true, force: true });
  rmSync(emptyRoot, { recursive: true, force: true });
});

/** A loader that returns the REAL `@ever-zero/plugin-opengap` bridge surface for the catalog-resolved package. */
const realOpenGapLoader: ManifestPackageLoader = async (pkg: string) => {
  if (pkg !== "@ever-zero/plugin-opengap") return undefined;
  // The host duck-types the module: only `readManifest`/`bridgeSelection` matter. These are the REAL
  // exported recognizer functions (not a fake) — the same ones the unit tests call directly.
  return { readManifest, bridgeSelection } satisfies ManifestBridgeModule;
};

// ===========================================================================
// (1) The REAL recognizer surface over a REAL on-disk agent.yaml (the plugin leg of the bridge).
// ===========================================================================

describe("E-F45b · the REAL @ever-zero/plugin-opengap recognizer reads a REAL on-disk agent.yaml", () => {
  it("readManifest parses the manifest FACTS from disk (name/version + model/runtime advisory facts)", async () => {
    const manifest = await readManifest(repoRoot);
    expect(manifest).toBeDefined();
    expect(manifest!.name).toBe("triage-analyst");
    expect(manifest!.version).toBe("1.2.0");
    // The advisory model/runtime facts rode through as DATA (read-only; never transcribed to ever.yml).
    expect(manifest!.model?.preferred).toBe("anthropic/claude-sonnet-4-6");
    expect(manifest!.runtime?.max_turns).toBe(6);
  });

  it("readManifest is an honest NO-OP (undefined) for a repo with NO agent.yaml on disk", async () => {
    expect(await readManifest(emptyRoot)).toBeUndefined();
  });

  it("bridgeSelection projects the recognized facts into a fragment carrying ONLY by-NAME refs (P9)", async () => {
    const manifest = await readManifest(repoRoot);
    const fragment = bridgeSelection(manifest!);
    // The advisory model/runtime facts are present in the fragment...
    expect(fragment.model?.preferred).toBe("anthropic/claude-sonnet-4-6");
    expect(fragment.runtime?.max_turns).toBe(6);
    // ...but secrets are BY NAME only — agent.yaml declares none, so the fragment carries `{}` (P9).
    expect(fragment.secrets).toEqual({});
  });
});

// ===========================================================================
// (2) The REAL host edge over the REAL catalog + REAL plugin — the AS-BUILT bridge behavior.
// ===========================================================================

describe("E-F45b · applyManifestBridge over the REAL catalog + REAL @ever-zero/plugin-opengap (as-built)", () => {
  const BASE: DeclarativeSelection = { providers: {}, extensions: ["opengap"] };

  it("the REAL catalog resolves the opt-in token to the REAL package (DATA, not a CLI literal)", () => {
    // FR-016/FR-018: the standard's name lives in the catalog table + the plugin, never in CLI source.
    expect(resolveCatalogPackage("opengap")).toBe("@ever-zero/plugin-opengap");
  });

  it("bridging the REAL plugin (which declares NO secrets today) is an honest NO-OP on the selection", async () => {
    // The real recognizer reads the real on-disk agent.yaml and produces a real fragment, but its
    // `secrets` is `{}` — and the host folds ONLY secrets. So the selection returns UNCHANGED (the
    // advisory model/runtime facts are NOT folded — DeclarativeSelection has no slot for them: as-built,
    // pinned here, not changed speculatively).
    const out = await applyManifestBridge({ root: repoRoot, selection: BASE, load: realOpenGapLoader });
    expect(out.secrets ?? {}).toEqual({});
    expect(out.extensions).toEqual(["opengap"]);
    // No model/runtime leaked onto the kernel selection (it carries only providers/extensions/secrets/...).
    const asRecord = out as unknown as Record<string, unknown>;
    expect(asRecord.model).toBeUndefined();
    expect(asRecord.runtime).toBeUndefined();
  });

  it("NOT opting the token into extensions: leaves the selection UNCHANGED (opt-in gate is real)", async () => {
    const native: DeclarativeSelection = { providers: {}, extensions: [] };
    const out = await applyManifestBridge({ root: repoRoot, selection: native, load: realOpenGapLoader });
    expect(out).toEqual(native);
  });
});

// ===========================================================================
// (3) THE FULL BRIDGE → BOOT PATH: a contributed secret NAME takes effect through the REAL kernel boot.
//
// The real @ever-zero/plugin-opengap declares no secrets, so to witness the END-TO-END effect of a bridged
// secret we drive `applyManifestBridge` with the SAME real catalog token (`opengap`) but a loader that
// returns a bridge module reading a REAL on-disk manifest file and contributing a secret BY NAME — then
// feed the bridged selection into the REAL `bootFromPlugins`. The bridged secret name proves it took
// effect by surfacing into `Selection.toApplyConfig().secrets` AND gating a selection-driven plugin's
// `apply` predicate ON so its provider binds. This is exactly the host→kernel wiring the bridge exists
// to drive (FR-015 + the kernel applicability seeding).
// ===========================================================================

const BRIDGED_SECRET = "TRIAGE_MODEL_KEY";
const MANIFEST_FILE = "external-agent.json"; // a real file the contributing bridge reads from disk.

/** A REAL bridge module: reads a real on-disk manifest, contributes ONE secret by NAME (never a value). */
function contributingBridge(): ManifestBridgeModule {
  return {
    async readManifest(root: string): Promise<unknown> {
      // Real fs read — undefined when the manifest file is absent (honest no-op).
      const { readFile } = await import("node:fs/promises");
      try {
        return JSON.parse(await readFile(join(root, MANIFEST_FILE), "utf8")) as unknown;
      } catch {
        return undefined;
      }
    },
    bridgeSelection(manifest: unknown) {
      // Project the manifest's declared secret REFERENCE by name (P9) — never a value.
      const m = manifest as { secretEnv?: string };
      return m.secretEnv ? { secrets: { [m.secretEnv]: `env:${m.secretEnv}` } } : { secrets: {} };
    },
  };
}

/** A loader binding the contributing bridge to the catalog-resolved package for the opt-in token. */
const contributingLoader: ManifestPackageLoader = async (pkg: string) =>
  pkg === "@ever-zero/plugin-opengap" ? contributingBridge() : undefined;

// A permissive pass-through schema for the in-test native agent (no schema needed for this path).
const PASSTHROUGH_SCHEMA: StandardSchema<unknown> = {
  "~standard": { version: 1, vendor: "e-f45b", validate: (value: unknown) => ({ value }) },
};

/** A deterministic in-test native AgentProvider so the kernel boots with an AgentProvider bound. */
function nativeAgentPlugin(): EverPlugin {
  const plan: PlanNode = { type: "page", props: { title: "e-f45b", by: "native" }, children: [] };
  const output: Output = makeOutput({ plan, schema: PASSTHROUGH_SCHEMA });
  const impl: AgentProvider = {
    async generate(): Promise<Output> {
      return output;
    },
    async *stream(): AsyncIterable<Delta> {
      yield { kind: "final", output } as unknown as Delta;
    },
  };
  return definePlugin({ name: "@ever-zero/e-f45b-native-agent", provides: [{ ref: AgentProviderRef, impl }] });
}

/** The marker sink name a selected secret-gated plugin contributes when its apply predicate fires ON. */
const GATED_SINK_NAME = "@ever-zero/e-f45b-secret-gated";

/**
 * A plugin whose `apply` PREDICATE decides opt-in FROM the selection `secrets:` surface — exactly the
 * applicability seam `Selection.toApplyConfig` feeds. It activates ONLY when the bridged secret NAME is
 * present in the selection; when active its `register()` contributes ONE marker observability sink onto
 * the EXISTING `ObservabilityPoint` (an accumulating point — no provider re-binding, no token conflict).
 * Its presence in `registry.contributions(ObservabilityPoint)` is the boot-level witness that the
 * bridged secret name reached the kernel applicability config AND drove the plugin's register phase.
 */
function secretGatedPlugin(onApply: (active: boolean) => void): EverPlugin {
  return {
    name: GATED_SINK_NAME,
    apply: (cfg) => {
      const secrets = (cfg as { secrets?: Record<string, string> }).secrets ?? {};
      const active = BRIDGED_SECRET in secrets;
      onApply(active);
      return active;
    },
    register(reg) {
      reg.get(ObservabilityPoint).add({ name: GATED_SINK_NAME, emit: () => {} });
    },
  };
}

describe("E-F45b · a bridged secret NAME takes effect through the REAL kernel boot (FR-015 + applicability)", () => {
  beforeAll(() => {
    writeFileSync(
      join(repoRoot, MANIFEST_FILE),
      JSON.stringify({ name: "triage-analyst", secretEnv: BRIDGED_SECRET }),
      "utf8",
    );
  });

  it("the host folds the contributed secret BY NAME into the DeclarativeSelection (P9, never a value)", async () => {
    const base: DeclarativeSelection = { providers: {}, extensions: ["opengap"] };
    const bridged = await applyManifestBridge({ root: repoRoot, selection: base, load: contributingLoader });
    // The bridged secret name is folded in as a BY-NAME ref — never a value (P9).
    expect(bridged.secrets).toEqual({ [BRIDGED_SECRET]: `env:${BRIDGED_SECRET}` });
    expect(JSON.stringify(bridged.secrets)).not.toContain("super-secret-value");
  });

  it("the bridged secret name surfaces into the kernel applicability config (Selection.toApplyConfig)", async () => {
    const base: DeclarativeSelection = { providers: {}, extensions: ["opengap"] };
    const bridged = await applyManifestBridge({ root: repoRoot, selection: base, load: contributingLoader });
    const applyCfg = new Selection(bridged).toApplyConfig();
    expect((applyCfg.secrets as Record<string, string>)[BRIDGED_SECRET]).toBe(`env:${BRIDGED_SECRET}`);
  });

  // The gated plugin's discriminator token is opted into `extensions:` in BOTH the ON and OFF cases, so
  // the register-gate axis is held CONSTANT; the ONLY variable across the two boots is whether the
  // bridged secret drives the `apply` predicate. This isolates the bridged-secret effect cleanly.
  const GATED_TOKEN = "gated"; // pluginNameDiscriminators("@ever-zero/e-f45b-secret-gated") includes "gated".

  it("booting the BRIDGED selection gates a secret-driven plugin's apply ON (the fragment took effect)", async () => {
    const base: DeclarativeSelection = { providers: {}, extensions: ["opengap", GATED_TOKEN] };
    const bridged = await applyManifestBridge({ root: repoRoot, selection: base, load: contributingLoader });

    let appliedActive: boolean | undefined;
    const gated = secretGatedPlugin((active) => {
      appliedActive = active;
    });
    const plugins = [nativeAgentPlugin(), gated];

    const booted = await bootFromPlugins(
      { root: repoRoot, env: {}, selection: bridged, secretsProvider: { get: () => undefined } },
      plugins,
    );

    // The kernel evaluated the predicate against the bridged selection's secrets surface → it fired ON.
    expect(appliedActive).toBe(true);
    // BOOT-LEVEL WITNESS: applicable AND extension-enabled ⇒ the gated plugin's register() ran, so its
    // marker sink is on the EXISTING point — proving the bridged secret name drove applicability through
    // the REAL boot register phase, not just the predicate callback.
    const sinks = booted.registry.contributions(ObservabilityPoint);
    expect(sinks.some((s) => s.name === GATED_SINK_NAME)).toBe(true);
    // And the boot itself succeeded (an AgentProvider is bound; the bridge did not break boot).
    expect(booted.runtime).toBeDefined();
  });

  it("WITHOUT the bridge (base selection has no secret) the same plugin's apply stays OFF (the gate is real)", async () => {
    // SAME extensions (register-gate axis held constant) — only the bridged secret is absent here.
    const base: DeclarativeSelection = { providers: {}, extensions: ["opengap", GATED_TOKEN] };

    let appliedActive: boolean | undefined;
    const gated = secretGatedPlugin((active) => {
      appliedActive = active;
    });
    const plugins = [nativeAgentPlugin(), gated];

    // Boot the UN-bridged base selection: the secret name is absent, so the predicate gates OFF.
    const booted = await bootFromPlugins(
      { root: repoRoot, env: {}, selection: base, secretsProvider: { get: () => undefined } },
      plugins,
    );
    expect(appliedActive).toBe(false);
    // Even though the token is extension-enabled, an inapplicable plugin's register() never runs — its
    // marker sink is ABSENT. Only the bridged secret flips this, so the bridge effect is what differs.
    const sinks = booted.registry.contributions(ObservabilityPoint);
    expect(sinks.some((s) => s.name === GATED_SINK_NAME)).toBe(false);
  });

  it("the bridge is an honest NO-OP when the contributing manifest file is ABSENT (no fabricated secret)", async () => {
    // emptyRoot has no external-agent.json → the contributing bridge's readManifest returns undefined.
    const base: DeclarativeSelection = { providers: {}, extensions: ["opengap"] };
    const out = await applyManifestBridge({ root: emptyRoot, selection: base, load: contributingLoader });
    expect(out.secrets ?? {}).toEqual({});
  });
});
