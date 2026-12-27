/**
 * @ever-zero/plugin-runtime-flue · test/substrate.test.ts — T011: pi-ai model substrate (not AI-SDK).
 *
 * Flue runs on pi-ai, where the model is a plain `"<vendor>/<name>"` STRING (e.g.
 *   "anthropic/claude-sonnet-4-6") — NOT an AI-SDK `LanguageModel` object and NOT an AI-gateway
 *   assumption (FR-013/FR-023). `toPiAiModelString` derives that string deterministically from the
 *   configured model FIELD (a `{vendor,name}` record or an already-canonical string), and the rendered
 *   agent carries it verbatim. The map never imports a model SDK (NFR-003 — checked in no-vendor-leak).
 *
 * Creds-free + deterministic. RED until T021.
 */

import { describe, expect, it } from "vitest";

import { toPiAiModelString } from "../src/gen/field-maps.js";
import { renderFlueAgent } from "../src/gen/agent-skeleton.js";

describe("toPiAiModelString — a pi-ai `<vendor>/<name>` string", () => {
  it("joins a {vendor,name} field into the pi-ai string form", () => {
    expect(toPiAiModelString({ vendor: "anthropic", name: "claude-sonnet-4-6" })).toBe(
      "anthropic/claude-sonnet-4-6",
    );
  });

  it("passes an already-canonical `<vendor>/<name>` string through unchanged", () => {
    expect(toPiAiModelString("anthropic/claude-opus-4-6")).toBe("anthropic/claude-opus-4-6");
  });

  it("is deterministic (same field → same string)", () => {
    const a = toPiAiModelString({ vendor: "openai", name: "gpt-5" });
    const b = toPiAiModelString({ vendor: "openai", name: "gpt-5" });
    expect(a).toBe(b);
    expect(a).toBe("openai/gpt-5");
  });
});

describe("the rendered agent carries the pi-ai model string (no AI-SDK object)", () => {
  it("the scaffold embeds the bare `<vendor>/<name>` string, not a model() constructor call", () => {
    const src = renderFlueAgent({
      name: "support",
      model: toPiAiModelString({ vendor: "anthropic", name: "claude-sonnet-4-6" }),
      instructions: "hi",
    });
    expect(src).toContain("anthropic/claude-sonnet-4-6");
    // No AI-SDK / gateway construction leaks into the pi-ai-shaped scaffold.
    expect(src).not.toMatch(/@ai-sdk|ai\/gateway|createOpenAI|openai\(|anthropic\(/);
  });
});
