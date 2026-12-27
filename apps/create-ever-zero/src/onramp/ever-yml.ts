/**
 * create-ever-zero — the minimal `ever.yml` schema + emitter (FR-018, NFR-002/NFR-003; §13.1, §46).
 *
 * Configuration is DATA, never a program: the root config is declarative YAML, `ever.config.ts`
 * is rejected (Appendix L.1, Constitution Principle 1). Provider selections are recorded as
 * TOKENS; no secret value is ever serialized — `assertNoInlineSecrets` gates every write so a
 * credential can never be committed (NFR-003, Principle 9).
 *
 * Mirrors `docs/specs/011-scaffolder-init/contracts/ever-yml.schema.ts`.
 *
 * M2 (resolved — STAYS in create-ever-zero): the emitter does NOT move to `@ever-zero/core`. It depends on
 * the `yaml` + `zod` runtime libraries (validation + serialization), and `@ever-zero/core` is
 * dependency-light by design (its only runtime dep is the Standard-Schema *interface* types) — so
 * pulling `yaml`/`zod` into core to host this emitter is the wrong trade. The shared on-ramp
 * CONTRACT this emitter is typed against (`ModelServing` / `ScaffoldOnboardingInputs`) lives in
 * `@ever-zero/core/onramp` and is consumed via `./contract.js`; the IO-free emitter logic stays here.
 */

import { stringify as yamlStringify } from "yaml";
import { z } from "zod";
import type { ModelServing, ScaffoldOnboardingInputs } from "./contract.js";

/** A Git host TOKEN (e.g. "github" | "gitlab" | "gitea" | "generic"); never a URL with creds. */
const GitHostToken = z.string().min(1);

/** Model/provider selection (§34, §46). `provider` is a token; `route` is a gateway fallback list. */
const ModelSelection = z.object({
  provider: z.string().min(1),
  route: z.array(z.string().min(1)).optional(),
});

/**
 * The minimal root config emitted by this feature. Additional fields (cache, brand, deploy,
 * improvement policy) are declared downstream and intentionally omitted (Appendix I, out of scope).
 * `.strict()` rejects unknown/function fields — configuration is data, not code (FR-018, §46).
 */
export const EverYmlSchema = z
  .object({
    site: z.object({
      name: z.string().min(1),
      locales: z.array(z.string()).optional(),
    }),
    git: GitHostToken,
    model: ModelSelection,
    output: z.enum(["site", "app", "mobile"]).optional(),
  })
  .strict();

export type EverYml = z.infer<typeof EverYmlSchema>;

// ─────────────────────────────────────────────── secrets-by-reference invariant ──

/**
 * NFR-003 / Principle 9: no raw secret may appear in ever.yml. A heuristic gate (not a full secret
 * scanner) that rejects obvious inlined credentials so a scaffold/init can never commit one.
 *
 * The default ruleset matches:
 *   - secret-bearing key/value pairs (`apiKey: …`, `password = …`, `bearer …`); and
 *   - well-known provider key prefixes anywhere in the text (`sk-…`, `ghp_…`, `AKIA…`, `xox[bp]-…`)
 *     that betray a pasted credential even when not on a `key: value` line.
 *
 * Exposed as `DEFAULT_SECRET_PATTERNS` and overridable via {@link assertNoInlineSecrets}'s options
 * so a consuming repo can tighten (never loosen below the default) the gate without forking.
 */
export const DEFAULT_SECRET_PATTERNS: readonly RegExp[] = [
  /(api[_-]?key|secret|token|password|passwd|bearer|client[_-]?secret|private[_-]?key)\s*[:=]\s*\S+/i,
  /\b(sk|pk|rk)-[A-Za-z0-9]{12,}\b/, // OpenAI/Stripe-style secret keys
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/, // GitHub tokens (ghp_/gho_/ghu_/ghs_/ghr_)
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, // Slack tokens
];

/**
 * Throw if `rawYaml` appears to contain an inlined secret (NFR-003 / Principle 9).
 *
 * @param rawYaml The serialized config text about to be written.
 * @param opts.patterns Additional patterns to enforce ON TOP OF {@link DEFAULT_SECRET_PATTERNS}
 *   (the defaults always run; this only tightens the gate, never relaxes it).
 * @throws {Error} when any pattern matches.
 */
export function assertNoInlineSecrets(
  rawYaml: string,
  opts: { patterns?: readonly RegExp[] } = {},
): void {
  const patterns = opts.patterns
    ? [...DEFAULT_SECRET_PATTERNS, ...opts.patterns]
    : DEFAULT_SECRET_PATTERNS;
  for (const pattern of patterns) {
    if (pattern.test(rawYaml)) {
      throw new Error(
        "ever.yml must reference secrets by name (NFR-003 / Principle 9) — refusing to write an inlined secret.",
      );
    }
  }
}

// ─────────────────────────────────────────────────────────────── model routing ──

/**
 * Map "who serves the model?" (§71.1) to a provider token + gateway route.
 * Hosted is the MVP default: AI SDK 6 + Gateway (Appendix L.2), routed anthropic→openai (§46).
 *
 * TODO(M2): finalize the "local" / "in-browser" model-provider token strings once the
 * corresponding model-provider plugins ship (agent track) — deferred: those plugins are unbuilt,
 * so the tokens stay placeholders; the emitted { provider, route } shape is already correct and
 * the hosted default works offline.
 */
function modelSelectionFor(serving: ModelServing): EverYml["model"] {
  switch (serving) {
    case "hosted":
      return { provider: "aisdk", route: ["anthropic", "openai"] };
    case "local":
      return { provider: "local" };
    case "in-browser":
      return { provider: "in-browser" };
    default: {
      // Exhaustiveness guard: a new ModelServing member is a compile error here, and an unknown
      // value at runtime (e.g. an untyped caller) fails fast rather than emitting a bad config.
      const _exhaustive: never = serving;
      throw new Error(`Unknown model serving option: ${String(_exhaustive)}`);
    }
  }
}

// ──────────────────────────────────────────────────────────────────── emitter ──

/** Build the validated `EverYml` object from onboarding inputs (no I/O). */
export function buildEverYml(inputs: ScaffoldOnboardingInputs): EverYml {
  const candidate: EverYml = {
    site: { name: inputs.name, locales: ["en"] },
    git: inputs.gitHost,
    model: modelSelectionFor(inputs.modelServing),
    output: "site",
  };
  // `.strict()` + the schema guarantee the shape; throws on any unexpected field.
  return EverYmlSchema.parse(candidate);
}

/**
 * Serialize a validated `EverYml` to YAML text. Runs the secrets gate before returning so the
 * caller can never write an inlined credential (NFR-003).
 */
export function renderEverYml(config: EverYml): string {
  const valid = EverYmlSchema.parse(config);
  const banner = "# ever.yml — declarative root config (data, not code). See Ever Zero design §13.1/§46.\n";
  const body = yamlStringify(valid);
  const raw = banner + body;
  assertNoInlineSecrets(raw);
  return raw;
}

/** Convenience: inputs → YAML text in one step. */
export function emitEverYml(inputs: ScaffoldOnboardingInputs): string {
  return renderEverYml(buildEverYml(inputs));
}
