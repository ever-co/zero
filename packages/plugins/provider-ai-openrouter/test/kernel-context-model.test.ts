/**
 * Regression: the provider must honor the operator's configured `agent.model` when booted THROUGH THE
 * KERNEL — not silently fall back to its DEFAULT model.
 *
 * THE BUG: the kernel builds a least-privilege `PluginContext`
 * whose `config` is the merged `ever.yml` (so the agent block is `ctx.config.agent`). The provider
 * factory read `ctx.agent`, which is ALWAYS `undefined` at real kernel boot → `parseOpenRouterAgentConfig`
 * fell back to `DEFAULT_OPENROUTER_MODEL`. The configured model was ignored on EVERY session; it only
 * surfaced once the default model (`anthropic/claude-3.5-sonnet`) was retired on OpenRouter and every
 * hosted turn started 404-ing ("No endpoints found for anthropic/claude-3.5-sonnet") despite the
 * materialized `ever.yml` (and the footer) showing the configured model.
 *
 * The unit suites never caught it because they construct the provider DIRECTLY with `{ agent: {...} }`
 * (bypassing the kernel's `ctx.config` shape). These tests exercise BOTH shapes.
 */

import { describe, expect, it } from "vitest";
import {
  openRouterDepsFromContext,
  DEFAULT_OPENROUTER_MODEL,
} from "../src/index.js";
import { resolveAgentBlock } from "@ever-zero/provider-ai-sdk";

const slug = (m: { vendor: string; name: string } | undefined) =>
  m ? `${m.vendor}/${m.name}` : undefined;

describe("kernel-shape boot context: configured agent.model is honored (not the default)", () => {
  it("reads the model from ctx.config.agent (the REAL kernel PluginContext shape)", () => {
    // Exactly what the kernel passes: the full merged ever.yml at `config`, NO top-level `agent`.
    const deps = openRouterDepsFromContext({
      config: {
        agent: {
          provider: "provider-ai-openrouter",
          model: { vendor: "anthropic", name: "claude-sonnet-4.6" },
          secretRef: "OPENROUTER_API_KEY",
        },
      },
    } as never);
    expect(slug(deps.config.model as never)).toBe("anthropic/claude-sonnet-4.6");
    // And the failover chain leads with the CONFIGURED model, not the default.
    const gw = deps.gatewayFactory(deps.config, "sk-or-test");
    expect(gw.chain[0]).toBe("anthropic/claude-sonnet-4.6");
  });

  it("still honors a direct ctx.agent block (tests / programmatic construction)", () => {
    const deps = openRouterDepsFromContext({
      agent: { model: { vendor: "openai", name: "gpt-4o-mini" } },
    });
    expect(slug(deps.config.model as never)).toBe("openai/gpt-4o-mini");
  });

  it("prefers an explicit ctx.agent over ctx.config.agent when both are present", () => {
    const deps = openRouterDepsFromContext({
      agent: { model: { vendor: "openai", name: "gpt-4o-mini" } },
      config: { agent: { model: { vendor: "anthropic", name: "claude-sonnet-4.6" } } },
    } as never);
    expect(slug(deps.config.model as never)).toBe("openai/gpt-4o-mini");
  });

  it("falls back to the CURRENT default model when neither agent nor config.agent is present", () => {
    const deps = openRouterDepsFromContext({});
    expect(slug(deps.config.model as never)).toBe(
      `${DEFAULT_OPENROUTER_MODEL.vendor}/${DEFAULT_OPENROUTER_MODEL.name}`,
    );
    // Guard the retired slug never returns as the default again.
    expect(slug(deps.config.model as never)).not.toBe("anthropic/claude-3.5-sonnet");
  });

  it("resolveAgentBlock precedence: agent › config.agent › undefined", () => {
    expect(resolveAgentBlock({ agent: { a: 1 } } as never)).toEqual({ a: 1 });
    expect(resolveAgentBlock({ config: { agent: { b: 2 } } } as never)).toEqual({ b: 2 });
    expect(resolveAgentBlock({} as never)).toBeUndefined();
    expect(resolveAgentBlock(undefined)).toBeUndefined();
  });
});
