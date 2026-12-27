/**
 * @ever-zero/export-github — T026 secrets-by-name.test.ts (TDD: written to FAIL first).
 *
 * Role: GitHub Models is the key-bearing prose target — the emitted prompt/config + the opt-in publish
 * leg reference the GitHub Models endpoint token BY NAME (`${env:GITHUB_TOKEN}` /
 * `os.environ["GITHUB_TOKEN"]`), NEVER inlined and never echoed; the by-name reference clears the
 * export-core embed guard, while inlining a secret VALUE is refused. A blank/whitespace key is treated
 * as ABSENT (reported, never used as an empty inlined needle). `0 export` itself stays creds-free
 * (`needs.secrets` empty); the token NAME is reserved under `ever.publish.secrets` for the opt-in
 * publish leg only — a NAME is exported, never a value.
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
import { GITHUB_MODELS_TOKEN_NAME } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));

describe("export-github — the endpoint token is referenced by name, never inlined", () => {
  it("exports the token NAME only (a name, not a value)", () => {
    expect(GITHUB_MODELS_TOKEN_NAME).toBe("GITHUB_TOKEN");
    expect(/^[A-Z][A-Z0-9_]*$/.test(GITHUB_MODELS_TOKEN_NAME)).toBe(true);
  });

  it("a by-name reference clears the embed guard (the value never appears)", () => {
    const secretValue = "ghp_DEADBEEFsecretvalue0123456789abcd";
    const art = buildMaterializedArtifact({
      path: "agent.prompt.yml",
      text:
        `# GitHub Models prompt/config\n` +
        `# token referenced BY NAME via \${env:${GITHUB_MODELS_TOKEN_NAME}} — never inlined\n`,
      target: "github",
      seed: 1,
      kind: "framework-prompt",
      sourceFacts: [],
      secretValues: [secretValue],
    });
    const body = new TextDecoder().decode(art.bytes);
    expect(body).toContain(GITHUB_MODELS_TOKEN_NAME);
    expect(body).not.toContain(secretValue);
    expect(art.provenance.status).toBe("Untrusted"); // born Untrusted regardless
  });

  it("refuses an artifact that inlines the secret VALUE", () => {
    const secretValue = "ghp_DEADBEEFsecretvalue0123456789abcd";
    expect(() =>
      buildMaterializedArtifact({
        path: "agent.prompt.yml",
        text: `token: "${secretValue}"  # INLINED — must be refused\n`,
        target: "github",
        seed: 1,
        kind: "framework-prompt",
        sourceFacts: [],
        secretValues: [secretValue],
      }),
    ).toThrow(SecretEmbedError);
  });

  it("treats a blank/whitespace key as ABSENT (reported, never an empty inlined needle)", () => {
    expect(classifySecretValue("")).toBe("absent");
    expect(classifySecretValue("   ")).toBe("absent");
    expect(classifySecretValue("ghp_real")).toBe("present");
    const art = buildMaterializedArtifact({
      path: "agent.prompt.yml",
      text: `# token via \${env:${GITHUB_MODELS_TOKEN_NAME}}\n`,
      target: "github",
      seed: 1,
      kind: "framework-prompt",
      sourceFacts: [],
      secretValues: ["", "   "],
    });
    expect(new TextDecoder().decode(art.bytes)).toContain(GITHUB_MODELS_TOKEN_NAME);
  });

  it("declares the token BY NAME in publish.secrets — reserved for the opt-in publish leg only", () => {
    const pkg = JSON.parse(
      readFileSync(join(here, "..", "package.json"), "utf8"),
    ) as { ever?: { needs?: { secrets?: string[] }; publish?: { secrets?: string[] } } };
    // `0 export` itself is creds-free: needs.secrets is empty.
    expect(pkg.ever?.needs?.secrets ?? []).toEqual([]);
    // The endpoint token is reserved BY NAME for the opt-in publish leg only (never a value).
    const publishSecrets = pkg.ever?.publish?.secrets ?? [];
    expect(publishSecrets).toContain(GITHUB_MODELS_TOKEN_NAME);
    for (const name of publishSecrets) {
      expect(/^[A-Z][A-Z0-9_]*$/.test(name)).toBe(true); // a NAME, never a value
    }
  });
});
