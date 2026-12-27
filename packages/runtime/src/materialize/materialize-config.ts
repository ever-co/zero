/**
 * 037 materialize engine — the `ever.yml materialize:`/`runtime:` config parser/validator (T023 support).
 * @ever-zero/runtime · packages/runtime/src/materialize/materialize-config.ts
 *
 * Role: parse + validate the declarative generation-layer keys a project may add to `ever.yml`,
 * mirroring `docs/specs/037-generation-layer/contracts/generation-layer.schema.json` field-for-field:
 * `runtime` (a bare target name OR the structured `{target, codegen}` form), `materialize:`
 * (`commit`/`seed`/`eval`/`regenerate`/`maxRetries`), and `secrets:` (BY NAME only, Principle 9). All
 * keys are OPTIONAL with sane defaults; omitting `runtime` is the native, code-free path (generation
 * dormant). L1 `typecheck` + L2 `runtimeValidate` accept only `"always"` (they cannot be silently
 * disabled); `eval.golden` is an enum; `codegen.outDir` may NOT be under `.ever/`; a secret VALUE that
 * looks like a credential rather than an env-var NAME is rejected.
 *
 * The HOST (apps/cli, T038) parses the YAML and calls this — the kernel never opens `ever.yml`
 * (Principle 1). Lives in the engine so both the engine and the CLI parser share ONE validator. Returns
 * the normalized {@link import("@ever-zero/core").GenerationEverConfig}. Reuses the `@ever-zero/core` config shapes;
 * NO vendor beyond the already-present `zod` runtime-validation dep (CON-001). Makes T023 green.
 */

import { z } from "zod";
import type {
  GenerationEverConfig,
  MaterializeConfig,
  RuntimeCodegenConfig,
} from "@ever-zero/core";

/** A heuristic: a secrets MAP value must be an env-var-style NAME, never an inline credential value. */
const SECRET_NAME = z
  .string()
  .min(1)
  .refine(
    (v) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(v),
    "a secret must be referenced by NAME (an env-var identifier), never an inline value (Principle 9)",
  );

const EVAL = z
  .object({
    typecheck: z.literal("always").optional(),
    runtimeValidate: z.literal("always").optional(),
    golden: z.enum(["off", "on-commit", "always"]).optional(),
  })
  .strict();

const MATERIALIZE = z
  .object({
    commit: z.boolean().optional(),
    seed: z.number().int().min(0).optional(),
    eval: EVAL.optional(),
    regenerate: z.enum(["on-fact-change", "manual"]).optional(),
    maxRetries: z.number().int().min(0).optional(),
  })
  .strict();

const CODEGEN = z
  .object({
    outDir: z
      .string()
      .min(1)
      .refine((v) => !/^\.ever\//.test(v.replace(/\\/g, "/")), "outDir MUST NOT be under .ever/ (the fact namespace)")
      .optional(),
  })
  .strict();

const RUNTIME = z.union([
  z.string().min(1),
  z
    .object({
      target: z.string().min(1).optional(),
      codegen: CODEGEN.optional(),
    })
    .passthrough(),
]);

/** The whole config — extra top-level keys (e.g. `brand`) are passed through (additionalProperties: true). */
const CONFIG = z
  .object({
    runtime: RUNTIME.optional(),
    materialize: MATERIALIZE.optional(),
    secrets: z.record(z.string(), SECRET_NAME).optional(),
  })
  .passthrough();

/** A successful parse — the normalized {@link GenerationEverConfig}. */
export interface MaterializeConfigOk {
  readonly ok: true;
  readonly config: GenerationEverConfig;
}

/** A failed parse — the first validation error (human-readable). */
export interface MaterializeConfigError {
  readonly ok: false;
  readonly error: string;
}

export type MaterializeConfigResult = MaterializeConfigOk | MaterializeConfigError;

/** Narrow a {@link MaterializeConfigResult} to the OK arm. */
export function isMaterializeConfigOk(result: MaterializeConfigResult): result is MaterializeConfigOk {
  return result.ok === true;
}

/** Normalize the validated `runtime` (sugar string OR structured) into the GenerationEverConfig fields. */
function normalizeRuntime(runtime: z.infer<typeof RUNTIME> | undefined): {
  runtime?: string;
  codegen?: RuntimeCodegenConfig;
} {
  if (runtime === undefined) return {};
  if (typeof runtime === "string") return { runtime };
  const out: { runtime?: string; codegen?: RuntimeCodegenConfig } = {};
  if (runtime.target !== undefined) out.runtime = runtime.target;
  if (runtime.codegen !== undefined) out.codegen = runtime.codegen;
  return out;
}

/**
 * Parse + validate a raw `ever.yml` object (already YAML-parsed by the host) into a normalized
 * {@link GenerationEverConfig}. Returns an OK result with the config, or an error result with the first
 * validation message. A native config (no `runtime` key) is VALID — generation stays dormant.
 */
export function parseMaterializeConfig(raw: unknown): MaterializeConfigResult {
  const parsed = CONFIG.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path.join(".");
    return { ok: false, error: `${path ? `${path}: ` : ""}${first?.message ?? "invalid materialize config"}` };
  }

  const data = parsed.data;
  const { runtime, codegen } = normalizeRuntime(data.runtime);
  const config: GenerationEverConfig = {
    ...(runtime !== undefined ? { runtime } : {}),
    ...(codegen !== undefined ? { codegen } : {}),
    ...(data.materialize !== undefined ? { materialize: data.materialize as MaterializeConfig } : {}),
    ...(data.secrets !== undefined ? { secrets: data.secrets } : {}),
  };
  return { ok: true, config };
}
