/**
 * @ever-zero/core · onramp/contract.ts — the on-ramp CONTRACT surface (011-scaffolder-init, D10).
 *
 * The typed shapes the three on-ramps (`create-ever-zero`, bare `0`, `0 init`) exchange — a faithful,
 * byte-identical copy of `docs/specs/011-scaffolder-init/contracts/onramp.contract.ts` and
 * `data-model.md`. Promoted here from `apps/create-ever-zero/src/onramp/contract.ts` so the scaffolder,
 * bare `0`, and `0 init` consume ONE shared CONTRACT and cannot drift (plan D10). `create-ever-zero`
 * re-exports these names, so every consumer's surface is unchanged — only the canonical home moved.
 *
 * Exposed on its OWN subpath (`@ever-zero/core/onramp`), mirroring `@ever-zero/core/git` + `@ever-zero/core/shadow`,
 * not the flat `@ever-zero/core` entry, so these names never collide with the main entry's surface.
 *
 * PURE TYPES + member-list constants — NO filesystem IO, no vendor import. The fs-bound on-ramp
 * ENGINE (autodiscover/classify-dir/detect/scaffold, and the `yaml`/`zod` ever.yml emitter) stays in
 * `apps/create-ever-zero`: @ever-zero/core is IO-free and dependency-light by design (Constitution Principle 8).
 *
 * EXTENDED (039-risk-tiers; native, generic phrasing — no product/regulator names): adds the
 * declarative `compliance:` governance block (`CompliancePolicy`/`KillSwitchConfig`/`AuditConfig`)
 * + the vendored `compliance:` JSON-Schema. The `risk_tier` reuses the canonical `RiskTier` from the
 * `@ever-zero/core/governance` slice (type-only import, no cycle). FR-001/010/012/017/020, NFR-006.
 */

import type { RiskTier } from "../governance/risk-tier.js";

// ───────────────────────────────────────────────────────────── classification ──

/** Cheap, deterministic directory scan — NO model call (NFR-005, Principle 4). */
export type DirectoryClassification =
  | { kind: "empty"; path: string }
  | { kind: "has-content"; path: string; content: ContentSummary }
  | { kind: "detected-app"; path: string; detection: DetectionResult };

export interface ContentSummary {
  /** Folders found at the root and the role inferred for each (§13.1 zero-config). */
  folders: Array<{ path: string; use: FolderUse; inferredFrom: InferredFrom }>;
}

export type FolderUse = "collection" | "rag" | "assets" | "singleton" | "ignore"; // §13.1
export type InferredFrom = "front-matter-md" | "prose-or-pdf" | "images" | "marker"; // §13.1

export type FrameworkId = "nextjs" | "astro"; // MVP only (NFR-007; §24.7, §71.2)

export interface FrameworkSignal {
  source: "next.config" | "astro.config" | "package.json-dependency";
  detail: string; // e.g. "next.config.mjs"
}

export interface DetectionResult {
  /** null → unrecognized; does NOT enter the detected-app branch (CL-3). */
  framework: FrameworkId | null;
  /** Reported to the user before offering choices (FR-011). */
  signals: FrameworkSignal[];
  /** e.g. "Contentful SDK", "DATABASE_URL in env" (§71.2). */
  notes?: string[];
}

// ────────────────────────────────────────────────────────────── on-ramp inputs ──

export type SeedSource =
  | { kind: "prompt"; intent?: string } // FR-006
  | { kind: "docs"; folder: string } // FR-005
  | { kind: "blank" }; // FR-007

export type ModelServing = "hosted" | "local" | "in-browser"; // §71.1 (hosted-first, §34)

export interface ScaffoldOnboardingInputs {
  name: string;
  seed: SeedSource;
  /** A TOKEN resolved via GitProvider (spec 008); never an inlined secret (NFR-003). */
  gitHost: string;
  modelServing: ModelServing;
}

export interface OnRampResult {
  /** The produced/initialized repo root. */
  root: string;
  /** Exactly what was written — for the non-destructiveness assertion (NFR-004). */
  createdPaths: string[];
  /** FR-003: every on-ramp commits. */
  committed: true;
  /** Always "<root>/ever.yml" (FR-018/020). */
  configPath: string;
}

// ────────────────────────────────────────────────────────── detected-app choice ──

/** Offered when an app is detected (§71.2). Only "init-in-place" is implemented in create-ever-zero. */
export type DetectedAppChoice = "init-in-place" | "source-migration" | "observe-traffic";

// ───────────────────────────────────────────── compliance: governance block (039) ──

/**
 * The declarative `compliance:` block (039-risk-tiers; FR-001, NFR-006) — the single governance
 * surface in ever.yml. FACTS, never code (Constitution Principle 1): governance is configuration,
 * never an ever.config.ts. The risk-tier ENGINE is core + ALWAYS-ON; named compliance FRAMEWORKS are
 * a separate opt-in registry owned by feature 047-compliance-frameworks and are REFERENCED (not
 * defined) here via the opaque `frameworks` pass-through.
 *
 * VENDORED from the AUTHORITATIVE spec contracts: the `risk_tier`/`kill_switch` types mirror
 * `docs/specs/039-risk-tiers/contracts/risk-tier.ts`; the validated payload mirrors
 * `docs/specs/039-risk-tiers/contracts/compliance-config.schema.json` — those spec copies are
 * authoritative. Lives on the IO-free on-ramp contract; PURE TYPES + a vendored schema string, no IO.
 *
 * Native, generic phrasing — NO product or regulator name appears here. All keys are OPTIONAL with
 * safe defaults: an absent `compliance:` block resolves to the safe `standard` tier (FR-002).
 */
export interface CompliancePolicy {
  /** One of the four ordered tiers; absent ⇒ `standard` (FR-002/016). Imported as RiskTier downstream. */
  risk_tier?: RiskTier;
  /** The critical-tier kill-switch control — declarative engage + a named-secret transport (FR-012/020). */
  kill_switch?: KillSwitchConfig;
  /** The audit-sink selection at high/critical — a sink selector + a named-secret transport (FR-010/020). */
  audit?: AuditConfig;
  /**
   * RESERVED for 047-compliance-frameworks: the opt-in framework selection. This engine treats it
   * as OPAQUE pass-through and does NOT interpret framework values (FR-017). Frameworks register
   * tier-conditional controls behind this engine's seam (tighten-only floor — FR-014/017); 047 owns
   * its schema. Typed `unknown` so the engine never reads into it.
   */
  frameworks?: unknown;
}

/** The critical-tier kill-switch config (FR-012). Mirrors the canonical contract `KillSwitchConfig`. */
export interface KillSwitchConfig {
  /** Whether the switch is currently engaged (declarative; also toggled by `0 compliance kill/resume`). */
  engaged?: boolean;
  /** Optional named-secret transport for an out-of-band engage signal (Principle 9 / FR-020 — by NAME only). */
  transportSecret?: string;
}

/** The governance audit-trail config at high/critical (FR-010/020) — sink selector + named secret. */
export interface AuditConfig {
  /** The audit-sink selector (a token resolved like any other Ever Zero provider selection). Absent on high/critical ⇒ fail closed. */
  sink?: string;
  /** Optional named-secret transport for the audit-sink (Principle 9 / FR-020 — by NAME only, never the value). */
  transportSecret?: string;
}

/**
 * The VENDORED `ever.yml compliance:` JSON-Schema as its EXACT authoritative raw text — a
 * byte-faithful copy of `docs/specs/039-risk-tiers/contracts/compliance-config.schema.json` (the
 * spec copy is authoritative). Embedded as a raw string so @ever-zero/core stays IO-free (Principle 8) —
 * no `node:fs` read at import time — while still exposing the EXACT bytes a downstream host validates
 * the parsed `compliance:` block against with its own validator (ajv/zod). `complianceConfigSchema`
 * is the parsed object form. (Mirrors the 036 `layoutSchemaJson` vendor precedent.)
 */
export const complianceConfigSchemaJson: string = `{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://zero.ever.co/schemas/039/compliance-config.schema.json",
  "title": "Ever Zero ever.yml \`compliance:\` block — the risk-tier governance configuration",
  "description": "The declarative governance configuration Ever Zero resolves once at boot (FR-001, FR-015). Facts, never code (Constitution Principle 1): governance is configuration, never an ever.config.ts. The risk-tier ENGINE is core; named compliance FRAMEWORKS are a separate opt-in registry owned by feature 047-compliance-frameworks and are referenced (not defined) here.",
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "risk_tier": {
      "description": "FR-001/009: the governance tier, one of four ordered values (low < standard < high < critical). low->auto (allow-by-default), standard->ask, high->ask+audit+least-privilege, critical->deny-by-default+audit+least-privilege+kill-switch. The mapping is fixed and monotonic. Absent => defaults to \`standard\` (FR-002). An unknown value is rejected at validation (FR-016).",
      "type": "string",
      "enum": ["low", "standard", "high", "critical"],
      "default": "standard"
    },
    "kill_switch": {
      "description": "FR-012: the critical-tier kill-switch control. When engaged (declaratively, or via \`0 compliance kill\`), the active policy gate flips to deny-everything for the environment so no further capability executes — without a code change or redeploy. Engaging it is itself recorded as a governance event. Only meaningful at risk_tier=critical.",
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "engaged": {
          "description": "Whether the kill-switch is currently engaged. Also toggled at runtime by \`0 compliance kill\`/\`resume\`.",
          "type": "boolean",
          "default": false
        },
        "transport_secret": {
          "description": "FR-020 / Principle 9: the NAME of a secret for an optional out-of-band engage signal transport. A name only — the secret value is resolved through the secrets provider and is NEVER stored in ever.yml.",
          "type": "string"
        }
      }
    },
    "audit": {
      "description": "FR-010/020: configuration for the governance audit trail required at high/critical. The audit-event shape and the swappable sink seam are core; concrete sink transports are plugins/config. A MANDATED audit tier with no resolvable sink fails closed (Acceptance #9, NFR-002).",
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "sink": {
          "description": "The audit-sink selector (a token resolved like any other Ever Zero provider selection). Absent on a high/critical tier => fail closed.",
          "type": "string"
        },
        "transport_secret": {
          "description": "FR-020 / Principle 9: the NAME of a secret for the audit-sink transport (e.g. an external log endpoint). A name only — never the secret value.",
          "type": "string"
        }
      }
    },
    "frameworks": {
      "description": "RESERVED for feature 047-compliance-frameworks. The opt-in selection of named compliance-FRAMEWORK packages (each registers tier-conditional controls behind the risk-tier engine's governance seam, and may only TIGHTEN the tier floor — FR-014/017). This engine treats the value as opaque pass-through and does NOT interpret it; 047 owns its schema. A framework may declare a minimum required tier; selecting it under a lower active risk_tier is a configuration error (FR-018).",
      "$comment": "Shape intentionally not constrained here — owned by docs/specs/047-compliance-frameworks/contracts/. Reserved so the engine accepts the field without forking the core (Principle 8/9)."
    }
  },
  "$comment": "Constitution Principle 6: no tier — not even \`low\` — disables the policy gate's existence or makes it bypassable; a tier selects the gate's DISPOSITION, never removes it (NFR-001). Principle 9: frameworks are opt-in, kernel-loaded, least-privilege, secrets by name. Principle 10: the posture + audit trail are reviewable and reversible, and self-improvement may never lower the tier floor (FR-014). Resolved once at boot, monotonic across all axes (FR-009/015)."
}
`;

/** The parsed schema object — the runtime-validated shape of the `compliance:` block. */
export const complianceConfigSchema = JSON.parse(complianceConfigSchemaJson) as {
  readonly type: string;
  readonly additionalProperties: boolean;
  readonly required?: readonly string[];
  readonly properties: {
    readonly risk_tier: { readonly enum: readonly string[]; readonly default?: string };
    readonly kill_switch: { readonly additionalProperties: boolean; readonly properties: Record<string, unknown> };
    readonly audit: { readonly additionalProperties: boolean; readonly properties: Record<string, unknown> };
    readonly frameworks: Record<string, unknown>;
  };
};

// ─────────────────────────────────────────────────────── config-name constants ──

/** §13.1: accepted config names (all equal; extensionless parsed as YAML). */
export const ACCEPTED_CONFIG_NAMES = [
  "ever.yml",
  ".ever.yml",
  "ever.json",
  ".ever.json",
  "ever",
  ".ever",
] as const;

/** Canonical root config name — non-colliding with the `.ever/` directory (FR-020; §13.1). */
export const ROOT_CONFIG_NAME = "ever.yml" as const;
