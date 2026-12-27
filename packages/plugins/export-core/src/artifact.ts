/**
 * @ever-zero/export-core — `MaterializedArtifact` builders + the secrets-by-name embed guard.
 *
 * Role: build a born-`Untrusted` {@link MaterializedArtifact} (reusing the REAL `@ever-zero/core` artifact
 * + provenance shapes) and ENFORCE the secrets-by-name invariant: an artifact's bytes may reference a
 * secret BY NAME (e.g. `${env:OPENAI_API_KEY}`) but may NEVER inline a secret VALUE. A blank/
 * whitespace secret value is treated as ABSENT (reported, never used as an empty embed needle) so a
 * missing secret can never become a false positive or an empty inlined value.
 *
 * The artifact is BORN `Untrusted` — this toolkit never clears the brand; only the policy gate (016),
 * reached via the 037 driver, does (Principle 6). The builder records provenance for `0 why`.
 *
 * FR/CON: FR-012 (secrets by name — never an inlined value), Principle 9 (least privilege / secrets by
 *   name), Principle 6 (born Untrusted), acceptance #11.
 */

import { brandUntrusted, type Untrusted } from "@ever-zero/core";
import type {
  ArtifactKind,
  FactRef,
  MaterializedArtifact,
  Provenance,
} from "@ever-zero/core";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Thrown when an artifact's bytes inline a secret VALUE (FR-012, Principle 9). */
export class SecretEmbedError extends Error {
  readonly path?: string;
  constructor(message: string, path?: string) {
    super(message);
    this.name = "SecretEmbedError";
    if (path !== undefined) this.path = path;
  }
}

/**
 * Classify a secret VALUE as `present` or `absent`. A blank/whitespace value is ABSENT (a missing
 * secret), NOT an empty inlined value — it is reported, never embedded (FR-012, acceptance #11).
 */
export function classifySecretValue(value: string): "present" | "absent" {
  return value.trim() === "" ? "absent" : "present";
}

/**
 * Guard that `bytes` inline NONE of the given secret VALUES. Blank/whitespace needles are ABSENT and
 * dropped (never matched — no false positive). Throws {@link SecretEmbedError} on an inlined value;
 * a by-NAME reference (the value never appears) passes (FR-012, Principle 9).
 */
export function guardNoInlinedSecret(
  bytes: Uint8Array,
  secretValues: readonly string[] = [],
  path?: string,
): void {
  const needles = secretValues.filter((v) => classifySecretValue(v) === "present");
  if (needles.length === 0) return;
  const text = decoder.decode(bytes);
  for (const needle of needles) {
    if (text.includes(needle)) {
      throw new SecretEmbedError(
        `export artifact${path ? ` "${path}"` : ""} inlines a secret VALUE — reference it BY NAME instead (FR-012, Principle 9).`,
        path,
      );
    }
  }
}

/** Inputs to {@link buildMaterializedArtifact}. */
export interface BuildArtifactInput {
  readonly path: string;
  readonly text: string;
  readonly target: string;
  readonly seed: number;
  readonly kind: ArtifactKind;
  readonly sourceFacts: readonly FactRef[];
  /** The generation path recorded into provenance (default `det` — most export artifacts). */
  readonly genPath?: "det" | "ai";
  /** The generator id recorded into provenance (default `template:export`). */
  readonly generator?: string;
  /** Secret VALUES the embed guard ensures are never inlined (the names are the by-name refs). */
  readonly secretValues?: readonly string[];
  readonly dataVersion?: string;
}

/**
 * Build a born-`Untrusted` {@link MaterializedArtifact} after RUNNING the embed guard over its bytes.
 * The provenance is stamped `Untrusted` — this toolkit never mints trust; only the policy gate does
 * (Principle 6). Throws {@link SecretEmbedError} if the bytes inline a secret value (FR-012).
 */
export function buildMaterializedArtifact(input: BuildArtifactInput): MaterializedArtifact {
  const bytes = encoder.encode(input.text);
  guardNoInlinedSecret(bytes, input.secretValues, input.path);
  const provenance: Provenance = {
    target: input.target,
    artifact: input.path,
    dataVersion: input.dataVersion ?? "unstamped",
    seed: input.seed,
    path: input.genPath ?? "det",
    generator: input.generator ?? "template:export",
    sourceFacts: input.sourceFacts.map((r) => `${r.source}:${r.key}`),
    validators: [],
    status: "Untrusted", // born Untrusted — only the policy gate clears it (P6)
    timestamp: new Date(0).toISOString(),
  };
  return { path: input.path, bytes, provenance };
}

/**
 * Brand a set of materialized artifacts `Untrusted` (the compile-time marker). The set stays branded
 * until a consumer clears the policy gate — this toolkit never `unwrap`s it (Principle 6).
 */
export function brandArtifacts(
  artifacts: readonly MaterializedArtifact[],
): Untrusted<MaterializedArtifact[]> {
  return brandUntrusted([...artifacts]);
}
