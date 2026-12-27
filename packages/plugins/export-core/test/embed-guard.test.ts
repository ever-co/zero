/**
 * @ever-zero/export-core — T009 embed-guard.test.ts (TDD: written to FAIL first).
 *
 * Role: the secrets-by-name embed guard refuses a `MaterializedArtifact` whose bytes inline a
 * secret-looking value, ACCEPTS a by-name reference, and treats a blank/whitespace secret as ABSENT
 * (reported, never an empty inlined value).
 *
 * FR/CON: FR-012, Principle 9, acceptance #11.
 */

import { describe, expect, it } from "vitest";
import {
  buildMaterializedArtifact,
  guardNoInlinedSecret,
  classifySecretValue,
  SecretEmbedError,
} from "../src/artifact.js";

const encoder = new TextEncoder();

describe("embed-guard — secrets by name only", () => {
  it("refuses bytes that inline a secret VALUE", () => {
    const bytes = encoder.encode("apiKey: sk-live-ABCD1234EFGH5678IJKL\n");
    expect(() => guardNoInlinedSecret(bytes, ["sk-live-ABCD1234EFGH5678IJKL"])).toThrow(SecretEmbedError);
  });

  it("accepts bytes that reference a secret BY NAME", () => {
    const bytes = encoder.encode("apiKey: ${env:OPENAI_API_KEY}\n");
    expect(() => guardNoInlinedSecret(bytes, ["sk-live-ABCD1234EFGH5678IJKL"])).not.toThrow();
  });

  it("treats a blank/whitespace secret value as ABSENT (not an empty inlined value)", () => {
    expect(classifySecretValue("")).toBe("absent");
    expect(classifySecretValue("   ")).toBe("absent");
    expect(classifySecretValue("\n\t ")).toBe("absent");
    expect(classifySecretValue("sk-live-XYZ")).toBe("present");
  });

  it("an absent secret value is not used as an embed needle (no false positive)", () => {
    const bytes = encoder.encode("note: nothing inlined here\n");
    // blank/whitespace needles are dropped → no throw
    expect(() => guardNoInlinedSecret(bytes, ["", "   "])).not.toThrow();
  });
});

describe("embed-guard — buildMaterializedArtifact runs the guard", () => {
  it("builds an artifact whose bytes reference secrets by name", () => {
    const art = buildMaterializedArtifact({
      path: "github/models.yaml",
      text: "key: ${env:GH_MODELS_TOKEN}\n",
      target: "github",
      seed: 1,
      kind: "framework-prompt",
      sourceFacts: [{ source: "config", key: "config" }],
      secretValues: ["ghp_realtokenvalue1234567890"],
    });
    expect(art.path).toBe("github/models.yaml");
    expect(art.provenance.status).toBe("Untrusted"); // born Untrusted
  });

  it("refuses to build an artifact that inlines a secret value", () => {
    expect(() =>
      buildMaterializedArtifact({
        path: "github/models.yaml",
        text: "key: ghp_realtokenvalue1234567890\n",
        target: "github",
        seed: 1,
        kind: "framework-prompt",
        sourceFacts: [],
        secretValues: ["ghp_realtokenvalue1234567890"],
      }),
    ).toThrow(SecretEmbedError);
  });
});
