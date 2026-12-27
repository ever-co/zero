// Contract: the MINIMAL ever.yml emitted by the on-ramps (Phase 1 sketch).
// Feature 011-scaffolder-init · Spec ../spec.md · Plan ../plan.md
//
// Schema uses Zod via Standard Schema, the kit-schema choice in Appendix L.3
// ("Zod via Standard Schema… keeps the validator swappable"). This is the SUBSET this feature
// writes — NOT the full Appendix I field schema (explicitly out of scope, spec.md "Out of Scope").
//
// Constitution: Principle 1 (declarative YAML, never code), Principle 9 (secrets by reference).
// Grounding: §13.1, §46, Appendix L.1/L.3.

import { z } from "zod";

/**
 * A Git host TOKEN resolved via the GitProvider registry (spec 008) — e.g. "github",
 * "gitlab", "gitea", "generic" (§35/§46). A token, never a URL with embedded credentials.
 */
const GitHostToken = z.string().min(1);

/**
 * Model/provider selection (§34, §46). Provider is a token; `route` is a gateway fallback list.
 * Example from §46: { provider: "aisdk", route: ["anthropic", "openai"] }.
 */
const ModelSelection = z.object({
  provider: z.string().min(1), // e.g. "aisdk" (AI SDK 6 + Gateway, Appendix L.2)
  route: z.array(z.string().min(1)).optional(), // gateway fallback order
});

/**
 * The minimal root config. Additional fields (cache, brand, deploy, improvement policy) are
 * declared downstream and intentionally omitted here.
 */
export const EverYmlSchema = z
  .object({
    site: z.object({
      name: z.string().min(1),
      locales: z.array(z.string()).optional(), // e.g. ["en"] (§46)
    }),
    git: GitHostToken, // §46: `git: github`
    model: ModelSelection, // §46: `model: { provider: aisdk, route: [...] }`
    output: z.enum(["site", "app", "mobile"]).optional(), // the renderer (§61) — optional here
  })
  // Principle 1 / FR-018: declarative facts only. No function/exec fields are permitted —
  // configuration is data, not a program (§46: "There is no .ts config").
  .strict();

export type EverYml = z.infer<typeof EverYmlSchema>;

// ─────────────────────────────────────────────── secrets-by-reference invariant ──

/**
 * NFR-003 / NFR-009 / Principle 9: no raw secret may appear in ever.yml. A credential is referenced by
 * name and resolved through a secrets provider. This guard rejects obvious inlined secrets so a
 * scaffold/init can never commit one. (Heuristic gate, not a full secret scanner.)
 *
 * NOTE (as built): the shipped gate in `apps/create-ever-zero/src/onramp/ever-yml.ts` HARDENS this sketch
 * (additively) — it exposes the full ruleset as `DEFAULT_SECRET_PATTERNS` and lets callers add
 * tighten-only patterns via `assertNoInlineSecrets(raw, { patterns })`. The shipped default matches:
 *   - secret-bearing key/value pairs incl. `client_secret` / `private_key` / `passwd`; AND
 *   - well-known provider key PREFIXES anywhere in the text:
 *       /\b(sk|pk|rk)-[A-Za-z0-9]{12,}\b/   (OpenAI/Stripe-style)
 *       /\bgh[pousr]_[A-Za-z0-9]{16,}\b/    (GitHub tokens)
 *       /\bAKIA[0-9A-Z]{16}\b/              (AWS access key id)
 *       /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/  (Slack tokens)
 * This single-pattern sketch below remains the minimum contract; the implementation is a superset.
 */
const SECRET_BEARING_PATTERN = /(api[_-]?key|secret|token|password|bearer)\s*[:=]\s*\S+/i;

export function assertNoInlineSecrets(rawYaml: string): void {
  if (SECRET_BEARING_PATTERN.test(rawYaml)) {
    throw new Error(
      "ever.yml must reference secrets by name (NFR-003 / Principle 9) — refusing to write an inlined secret.",
    );
  }
}

// ─────────────────────────────────────────────────────────── example output ──

/** The shape a fresh `npx create-ever-zero acme` (hosted model, github) would emit (§71.1). */
export const EXAMPLE_EVER_YML: EverYml = {
  site: { name: "acme", locales: ["en"] },
  git: "github",
  model: { provider: "aisdk", route: ["anthropic", "openai"] },
  output: "site",
};
