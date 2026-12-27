/**
 * @ever-zero/compliance-sec · config.ts — parse the package's own `compliance_sec` ever.yml options block
 * (047-compliance-sec; U2/T017). FR-010 (secrets by NAME), FR-013 (the options block; separate from the
 * 039 `compliance:` block), Principle 9 (least privilege, secrets by name), NFR-006 (no SEC type
 * crosses the seam — this parser lives only in the package).
 *
 * Declarative-only: the block is validated against the vendored `contract.schema.json` shape. All keys
 * are optional with safe defaults (an absent block uses the package defaults). The `transportSecret` is
 * a NAME only — a blank/whitespace value is treated as ABSENT (fail loud, never sent), and an inlined
 * secret VALUE (heuristically a long token-shaped string) fails loud — mirroring the kernel
 * resolveSecret blank-guard + the deploy-vercel VERCEL_NEEDS by-name precedent.
 *
 * SEC double-quote house style; pure (no IO).
 *
 * [NEEDS CLARIFICATION] the canonical declared-disclosure vocabulary + placement — the proposed default
 * (encoded in DISCLOSURE_KEYS below) is relationship/conflicts/privacy-notice/safeguards declared at
 * `compliance_sec.disclosures.present`; the final key set + placement are routed to Governance.
 */

import { isRiskTier } from "@ever-zero/core/governance";
import type { RiskTier } from "@ever-zero/core/governance";

import type {
  DisclosureDeclaration,
  DisclosureKey,
  RetentionDeclaration,
  Sec17a4AuditConfig,
  SecComplianceConfig,
} from "./contract.js";

const DISCLOSURE_KEYS: readonly DisclosureKey[] = [
  "relationship",
  "conflicts",
  "privacy-notice",
  "safeguards",
];

/**
 * Parse + validate the `compliance_sec` options block (FR-013). An absent block yields an empty config
 * (the package defaults apply at resolve time). Throws loudly on an invalid tier, an unknown disclosure
 * key, or an inlined/blank `transportSecret` (secrets by NAME only, FR-010/Principle 9).
 */
export function parseSecConfig(block: unknown): SecComplianceConfig {
  if (block === undefined || block === null) return {};
  if (typeof block !== "object") {
    throw new Error("[compliance-sec] the `compliance_sec` block must be an object (FR-013)");
  }
  const raw = block as Record<string, unknown>;
  const config: { -readonly [K in keyof SecComplianceConfig]: SecComplianceConfig[K] } = {};

  if (raw.minTier !== undefined) config.minTier = parseTier(raw.minTier);
  if (raw.audit !== undefined) config.audit = parseAudit(raw.audit);
  if (raw.disclosures !== undefined) config.disclosures = parseDisclosures(raw.disclosures);

  return config;
}

function parseTier(value: unknown): RiskTier {
  if (!isRiskTier(value)) {
    throw new Error(
      `[compliance-sec] minTier '${String(value)}' is not a valid risk tier ` +
        `(low | standard | high | critical)`,
    );
  }
  return value;
}

function parseAudit(value: unknown): Sec17a4AuditConfig {
  if (typeof value !== "object" || value === null) {
    throw new Error("[compliance-sec] `compliance_sec.audit` must be an object");
  }
  const raw = value as Record<string, unknown>;
  const audit: { -readonly [K in keyof Sec17a4AuditConfig]: Sec17a4AuditConfig[K] } = {};

  if (raw.sink !== undefined) {
    if (typeof raw.sink !== "string" || raw.sink.length === 0) {
      throw new Error("[compliance-sec] `audit.sink` must be a non-empty selector string");
    }
    audit.sink = raw.sink;
  }
  if (raw.retention !== undefined) audit.retention = parseRetention(raw.retention);
  if (raw.transportSecret !== undefined) {
    audit.transportSecret = parseSecretName(raw.transportSecret);
  }
  return audit;
}

/**
 * Validate a by-name secret reference (FR-010, Principle 9). A blank/whitespace value is ABSENT (fail
 * loud — never sent). A value that looks like an inlined secret VALUE (a long token-shaped string) is
 * rejected — the field is a NAME only. A conventional env-var-style NAME (UPPER_SNAKE / short) passes.
 */
function parseSecretName(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("[compliance-sec] `audit.transportSecret` must be a string secret NAME (P9)");
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error(
      "[compliance-sec] `audit.transportSecret` is blank — a blank secret is treated as ABSENT " +
        "(fail loud; never sent). Provide a secret NAME or omit the field (FR-010/P9).",
    );
  }
  // Heuristic inline-secret guard: a secret NAME is a short identifier (letters/digits/_/-, no spaces,
  // conventionally UPPER_SNAKE). A real token VALUE is long and/or carries non-identifier characters.
  // Reject anything that looks like an inlined VALUE rather than a NAME (P9).
  const looksLikeName = /^[A-Za-z][A-Za-z0-9_-]*$/.test(trimmed) && trimmed.length <= 32;
  const looksLikeInlineSecret =
    trimmed.length > 24 || /[^A-Za-z0-9_-]/.test(value) || /[a-z].*-.*[0-9a-f]{8,}/.test(trimmed);
  if (!looksLikeName || looksLikeInlineSecret || trimmed.includes(" ")) {
    throw new Error(
      "[compliance-sec] `audit.transportSecret` must be a secret NAME, never an inlined value " +
        "(P9 — the value is resolved through the secrets provider, never stored in ever.yml).",
    );
  }
  return trimmed;
}

function parseRetention(value: unknown): RetentionDeclaration {
  if (typeof value !== "object" || value === null) {
    throw new Error("[compliance-sec] `audit.retention` must be an object");
  }
  const raw = value as Record<string, unknown>;
  if (typeof raw.years === "number") {
    if (!Number.isInteger(raw.years) || raw.years < 1) {
      throw new Error("[compliance-sec] `audit.retention.years` must be an integer >= 1");
    }
    return { years: raw.years };
  }
  if (typeof raw.byRecordClass === "object" && raw.byRecordClass !== null) {
    const entries = Object.entries(raw.byRecordClass as Record<string, unknown>);
    const byRecordClass: Record<string, { years: number }> = {};
    for (const [cls, win] of entries) {
      const years = (win as { years?: unknown })?.years;
      if (typeof years !== "number" || !Number.isInteger(years) || years < 1) {
        throw new Error(`[compliance-sec] retention for class '${cls}' must be an integer >= 1`);
      }
      byRecordClass[cls] = { years };
    }
    return { byRecordClass };
  }
  throw new Error("[compliance-sec] `audit.retention` must declare `years` or `byRecordClass`");
}

function parseDisclosures(value: unknown): DisclosureDeclaration {
  if (typeof value !== "object" || value === null) {
    throw new Error("[compliance-sec] `compliance_sec.disclosures` must be an object");
  }
  const raw = value as Record<string, unknown>;
  const present = raw.present;
  if (present === undefined) return { present: [] };
  if (!Array.isArray(present)) {
    throw new Error("[compliance-sec] `disclosures.present` must be an array of disclosure keys");
  }
  const keys: DisclosureKey[] = [];
  for (const k of present) {
    if (typeof k !== "string" || !(DISCLOSURE_KEYS as readonly string[]).includes(k)) {
      throw new Error(
        `[compliance-sec] unknown disclosure key '${String(k)}' ` +
          `(expected one of ${DISCLOSURE_KEYS.join(", ")})`,
      );
    }
    keys.push(k as DisclosureKey);
  }
  return { present: keys };
}
