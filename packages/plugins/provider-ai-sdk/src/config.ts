/**
 * @ever-zero/provider-ai-sdk · config.ts — the declarative `ever.yml` `agent:` slice (data-model §5).
 *
 * Selection + tuning is data, never code (Constitution Principle 1; Appendix L.1 — `ever.yml`
 * is declarative/non-executable, never `ever.config.ts`). The model is a FIELD (a gateway
 * `provider/model` string), changeable with NO adapter-code edit (FR-007, FR-014). The gateway
 * credential is referenced BY NAME (`secretRef`) — a secret VALUE in `ever.yml` is rejected
 * (FR-009, NFR-005, Principle 9).
 *
 * TODO(C2 — spec Clarification 2): the bounded-repair `maxAttempts` default below is provisional;
 *   the design doc names "validate / repair" without a limit. Routed to Governance (research.md C2).
 * TODO(C1 — spec Clarification 1): whether a built-in default provider/model ships (so the block
 *   is optional) vs. BYO before the first synthesis request. Routed to Governance (research.md C1).
 */

import { z } from "zod";

/** A gateway `provider/model` selection. Mirrors `ever.yml` `model: { vendor, name }`. */
export interface ModelField {
  /** Gateway provider string, e.g. "anthropic" (a FIELD of the Agent, FR-014). */
  vendor: string;
  /** Gateway model string, e.g. "claude-sonnet-4-5". */
  name: string;
}

/** Per-request routing + ordered failover policy (FR-008, data-model §5). */
export interface GatewayRouting {
  /** Ordered failover alternates; tried in order after the primary errors. */
  fallbacks: ModelField[];
}

/** Bounded validate/repair policy (NFR-001, data-model §5). */
export interface RepairPolicy {
  /** Max repair attempts before the request is rejected. TODO(C2): default is provisional. */
  maxAttempts: number;
  /** MUST reject on exhaustion — invalid output is NEVER passed through (FR-005). */
  onExhaustion: "reject";
}

/** The parsed, validated `agent:` block (data-model §5). */
export interface AgentConfig {
  /** The AgentProvider token's plugin id; the default is this package. */
  provider: string;
  /** The model FIELD — provider/model selection (FR-014). */
  model: ModelField;
  /** Optional routing + failover (FR-008). */
  routing?: GatewayRouting;
  /** NAME of the gateway credential — resolved by the secrets provider (FR-009). */
  secretRef: string;
  /** Bounded validate/repair (NFR-001). Defaulted when absent. */
  repair: RepairPolicy;
}

/** Provisional default repair bound. TODO(C2): routed to Governance (research.md C2). */
export const DEFAULT_REPAIR_POLICY: RepairPolicy = {
  maxAttempts: 2,
  onExhaustion: "reject",
};

/** This plugin's id; also the default `provider` value when the block omits it. */
export const PROVIDER_ID = "provider-ai-sdk";

const ModelFieldSchema = z.object({
  vendor: z.string().min(1),
  name: z.string().min(1),
});

const RoutingSchema = z.object({
  fallbacks: z.array(ModelFieldSchema).default([]),
});

const RepairSchema = z.object({
  maxAttempts: z.number().int().positive(),
  onExhaustion: z.literal("reject"),
});

/**
 * A `secretRef` is a NAME, never a value. We reject anything that looks like an inlined
 * credential (whitespace, an obvious key prefix, or an over-long opaque token) so a secret
 * value in `ever.yml` fails loud (FR-009, NFR-005, Principle 9). Heuristic, but conservative:
 * real env-style names are short, contain no spaces, and are not `sk-…`/`gsk_…`-style keys.
 */
function looksLikeSecretValue(ref: string): boolean {
  if (/\s/.test(ref)) return true; // names have no whitespace
  if (/^(sk|gsk|pk|rk|api|key|bearer)[-_]/i.test(ref)) return true; // common key prefixes
  if (ref.length > 64) return true; // names are short; opaque tokens are long
  return false;
}

const SecretRefSchema = z
  .string()
  .min(1)
  .refine((v) => !looksLikeSecretValue(v), {
    message:
      "secretRef must be a NAME, never an inlined secret value — store the value in the secrets provider (FR-009, NFR-005, Principle 9)",
  });

/** The raw `agent:` block schema as it appears in `ever.yml`. */
export const AgentConfigSchema = z.object({
  provider: z.string().min(1).default(PROVIDER_ID),
  model: ModelFieldSchema,
  routing: RoutingSchema.optional(),
  secretRef: SecretRefSchema,
  repair: RepairSchema.optional(),
});

export type RawAgentConfig = z.input<typeof AgentConfigSchema>;

/**
 * Parse + validate a raw `ever.yml` `agent:` block into a normalized {@link AgentConfig}.
 * Throws (Zod) on an invalid block — including a `secretRef` that holds a value, not a name.
 */
export function parseAgentConfig(raw: unknown): AgentConfig {
  const parsed = AgentConfigSchema.parse(raw);
  return {
    provider: parsed.provider,
    model: parsed.model,
    ...(parsed.routing ? { routing: { fallbacks: parsed.routing.fallbacks } } : {}),
    secretRef: parsed.secretRef,
    repair: parsed.repair ?? DEFAULT_REPAIR_POLICY,
  };
}

/** Render one {@link ModelField} as the gateway `provider/model` string the SDK routes on. */
export function modelFieldToString(field: ModelField): string {
  return `${field.vendor}/${field.name}`;
}

/**
 * The ordered list of `provider/model` strings to try: primary first, then failovers, with
 * consecutive/duplicate entries collapsed so the same provider is never retried twice in a row
 * (a fallback identical to the primary would only waste a hop). Order is otherwise preserved.
 */
export function modelChain(config: AgentConfig): string[] {
  const primary = modelFieldToString(config.model);
  const fallbacks = (config.routing?.fallbacks ?? []).map(modelFieldToString);
  const ordered = [primary, ...fallbacks];
  // Dedupe while preserving first-seen order (a duplicate fallback adds no failover value).
  const seen = new Set<string>();
  const chain: string[] = [];
  for (const id of ordered) {
    if (seen.has(id)) continue;
    seen.add(id);
    chain.push(id);
  }
  return chain;
}
