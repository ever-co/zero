/**
 * @ever-zero/plugin-opengap — T046 opt-in / additive guard (045, FR-001, FR-017, NFR-002).
 *
 * "Improve additively, never remove." Two load-bearing invariants for the integration plugin:
 *   (a) OFF (its name-tokens absent from `ever.yml extensions:`) => zero behavior change. The `apply`
 *       predicate is FALSE for every non-selecting config, so the host never activates the plugin,
 *       nothing is recognized, and no native / `.ever/` behavior is touched. The plugin contributes
 *       nothing until it is explicitly named.
 *   (b) ON => the selection only ADDS the OpenGap convention (id `opengap`) on top of the native
 *       conventions — it neither renames nor removes any existing public export, and it mutates no
 *       input it is handed.
 *
 * Offline-deterministic: pure predicate calls + the in-plugin convention value object. No fs writes,
 * no model, no network. This is the additive twin of `opt-in.test.ts` (T008) — it asserts the
 * *additive* contract (nothing removed; off == inert) rather than just the name-token matcher.
 */

import { describe, expect, it } from "vitest";

import plugin, {
  convention,
  isOpenGapSelected,
  OPENGAP_NAME_TOKENS,
} from "../src/index.js";
import * as surface from "../src/index.js";

type ApplyFn = (cfg: unknown, env: unknown) => boolean;

describe("T046 — OFF == inert: the plugin changes nothing until it is named (FR-001, FR-017)", () => {
  it("apply() is FALSE for every config that does not name the plugin", () => {
    const applyFn = plugin.apply as ApplyFn;
    // No extensions key at all (the kernel's all-enabled default is the HOST's concern, not ours).
    expect(applyFn({}, {})).toBe(false);
    // An explicit empty list names nobody.
    expect(applyFn({ extensions: [] }, {})).toBe(false);
    // Other plugins selected, opengap absent.
    expect(applyFn({ extensions: ["graphql", "deploy-vercel"] }, {})).toBe(false);
    // A non-array extensions value is ignored defensively (still off).
    expect(applyFn({ extensions: "opengap" }, {})).toBe(false);
  });

  it("does not mutate the config it is handed when deciding it is OFF", () => {
    const cfg = { extensions: ["graphql"] };
    const before = JSON.stringify(cfg);
    (plugin.apply as ApplyFn)(cfg, {});
    expect(JSON.stringify(cfg)).toBe(before);
  });
});

describe("T046 — ON only ADDS the opengap convention (additive; nothing removed, NFR-002)", () => {
  it("apply() flips TRUE for any canonical name-token (and ONLY then)", () => {
    const applyFn = plugin.apply as ApplyFn;
    for (const token of OPENGAP_NAME_TOKENS) {
      expect(applyFn({ extensions: [token] }, {})).toBe(true);
    }
    // A near-miss token does NOT enable it (must be an exact canonical token).
    expect(applyFn({ extensions: ["opengaps"] }, {})).toBe(false);
    expect(isOpenGapSelected(["open-gap"])).toBe(false);
  });

  it("selecting it contributes EXACTLY the additive 'opengap' convention (no native convention touched)", () => {
    const conv = convention();
    // The plugin contributes its OWN convention id — never a core `Convention` member (036 is closed).
    expect(conv.id).toBe("opengap");
    expect(conv.pluginGated).toBe(true);
    // It is fingerprinted by the standard's required pair — purely additive recognition.
    expect(conv.fingerprint.requires).toEqual(["agent.yaml", "SOUL.md"]);
  });
});

describe("T046 — the public surface is preserved (additive-only; never a removed/renamed export)", () => {
  it("keeps the default export present (the plugin object — downstream importers do not break)", () => {
    // `import plugin from ...` and `import * as surface; surface.default` must both resolve.
    expect(plugin).toBeDefined();
    expect((surface as { default?: unknown }).default).toBeDefined();
  });

  it("keeps every load-bearing NAMED public export present (downstream importers do not break)", () => {
    // A representative slice of the frozen public surface prior units published. If any of these
    // disappear, the change is a REMOVAL — forbidden by "improve additively, never remove".
    const required = [
      "openGapPlugin",
      "isOpenGapRepo",
      "convention",
      "recognize",
      "readManifest",
      "bridgeSelection",
      "toRiskTier",
      "mapComplianceTier",
      "deterministicTarget",
      "supportRecord",
      "isOpenGapSelected",
      "OPENGAP_NAME_TOKENS",
      "validateOpenGapConfigBlock",
      "recognizeInstructions",
      "recognizeSkills",
      "recognizeMemory",
      "recognizeKnowledge",
      "recognizeTools",
      "recognizeAgents",
      "recognizeHooks",
      "recognizeWorkflows",
    ];
    const keys = new Set(Object.keys(surface));
    for (const name of required) {
      expect(keys.has(name)).toBe(true);
    }
  });
});
