/**
 * @ever-zero/export-openai — T023 secrets-by-name.test.ts (TDD: written to FAIL first).
 *
 * Role: the OpenAI provider key the emitted Agents-SDK artifact uses is referenced BY NAME
 * (`${env:OPENAI_API_KEY}` / `os.environ["OPENAI_API_KEY"]`), NEVER inlined and never echoed; the
 * by-name reference clears the export-core embed guard, while inlining a secret VALUE is refused. A
 * blank/whitespace key is treated as ABSENT (reported, never used as an empty inlined needle). The
 * adapter declares the provider key BY NAME (its needs.secrets) — only for the opt-in publish leg; the
 * key NAME is exported, never a value.
 *
 * FR/CON: FR-012 (secrets by name — never an inlined value), Principle 9 (least privilege / by name),
 *   acceptance #11.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SecretEmbedError,
  buildMaterializedArtifact,
  classifySecretValue,
} from "@ever-zero/export-core";
import { OPENAI_API_KEY_NAME } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));

describe("export-openai — the provider key is referenced by name, never inlined", () => {
  it("exports the provider key NAME only (a name, not a value)", () => {
    expect(OPENAI_API_KEY_NAME).toBe("OPENAI_API_KEY");
    // The exported value is a NAME — it must look nothing like a key value.
    expect(/^[A-Z][A-Z0-9_]*$/.test(OPENAI_API_KEY_NAME)).toBe(true);
  });

  it("a by-name reference clears the embed guard (the value never appears)", () => {
    const secretValue = "sk-live-DEADBEEFsecretvalue0123456789";
    // The emitted artifact references the key BY NAME — the value is never present.
    const art = buildMaterializedArtifact({
      path: "agent.py",
      text:
        `import os\n` +
        `client_key = os.environ["${OPENAI_API_KEY_NAME}"]  # by name, never inlined\n`,
      target: "openai",
      seed: 1,
      kind: "agent-entry",
      sourceFacts: [],
      secretValues: [secretValue],
    });
    const body = new TextDecoder().decode(art.bytes);
    expect(body).toContain(OPENAI_API_KEY_NAME);
    expect(body).not.toContain(secretValue);
    expect(art.provenance.status).toBe("Untrusted"); // born Untrusted regardless
  });

  it("refuses an artifact that inlines the secret VALUE", () => {
    const secretValue = "sk-live-DEADBEEFsecretvalue0123456789";
    expect(() =>
      buildMaterializedArtifact({
        path: "agent.py",
        text: `client_key = "${secretValue}"  # INLINED — must be refused\n`,
        target: "openai",
        seed: 1,
        kind: "agent-entry",
        sourceFacts: [],
        secretValues: [secretValue],
      }),
    ).toThrow(SecretEmbedError);
  });

  it("treats a blank/whitespace key as ABSENT (reported, never an empty inlined needle)", () => {
    expect(classifySecretValue("")).toBe("absent");
    expect(classifySecretValue("   ")).toBe("absent");
    expect(classifySecretValue("sk-real")).toBe("present");
    // A blank needle never causes a false positive — the by-name artifact still builds.
    const art = buildMaterializedArtifact({
      path: "agent.py",
      text: `client_key = os.environ["${OPENAI_API_KEY_NAME}"]\n`,
      target: "openai",
      seed: 1,
      kind: "agent-entry",
      sourceFacts: [],
      secretValues: ["", "   "],
    });
    expect(new TextDecoder().decode(art.bytes)).toContain(OPENAI_API_KEY_NAME);
  });

  it("declares the provider key BY NAME in needs.secrets — reserved for the opt-in publish leg", () => {
    const pkg = JSON.parse(
      readFileSync(join(here, "..", "package.json"), "utf8"),
    ) as { ever?: { needs?: { secrets?: string[] }; publish?: { secrets?: string[] } } };
    // `0 export` itself is creds-free: needs.secrets is empty.
    expect(pkg.ever?.needs?.secrets ?? []).toEqual([]);
    // The provider key is reserved BY NAME for the opt-in publish leg only (never a value).
    const publishSecrets = pkg.ever?.publish?.secrets ?? [];
    expect(publishSecrets).toContain(OPENAI_API_KEY_NAME);
    for (const name of publishSecrets) {
      expect(/^[A-Z][A-Z0-9_]*$/.test(name)).toBe(true); // a NAME, never a value
    }
  });
});
