/**
 * Additive coverage for the footer model: the new immutable mutators (withDeployedUrl, withModel,
 * withMode, withUsage) and the single-source `formatFooter` line. The pre-existing initialFooter +
 * withPreviewUrl behavior is unchanged; `formatFooter` reproduces the exact line the Ink <Footer/>
 * rendered before (model · mode · $cost · branch · preview) when no deployed URL is set.
 */

import { describe, expect, it } from "vitest";
import {
  initialFooter,
  withPreviewUrl,
  withDeployedUrl,
  withModel,
  withMode,
  withUsage,
  formatFooter,
  RESOLVING_MODEL,
} from "../../src/console/footer-state.js";

describe("footer mutators are immutable (additive)", () => {
  it("withDeployedUrl sets the deployed URL without mutating the source", () => {
    const f0 = initialFooter("main", "prompt");
    const f1 = withDeployedUrl(f0, "https://acme.sites.example");
    expect(f0.deployedUrl).toBeNull();
    expect(f1.deployedUrl).toBe("https://acme.sites.example");
  });

  it("withModel replaces the resolving placeholder", () => {
    const f0 = initialFooter("main", "prompt");
    expect(f0.model).toBe(RESOLVING_MODEL);
    const f1 = withModel(f0, "routed-model-x");
    expect(f1.model).toBe("routed-model-x");
    expect(f0.model).toBe(RESOLVING_MODEL); // immutable.
  });

  it("withMode flips the footer mode immutably", () => {
    const f0 = initialFooter("main", "prompt");
    const f1 = withMode(f0, "accept-edits");
    expect(f0.mode).toBe("prompt");
    expect(f1.mode).toBe("accept-edits");
  });

  it("withUsage accumulates tokens + cost and clamps to >= 0", () => {
    const f0 = initialFooter("main", "prompt");
    const f1 = withUsage(f0, { tokens: 100, costUsd: 0.01 });
    const f2 = withUsage(f1, { tokens: 50 });
    expect(f2.tokens).toBe(150);
    expect(f2.costUsd).toBeCloseTo(0.01);
    // A negative net is clamped (never shows a negative spend).
    expect(withUsage(f0, { tokens: -10, costUsd: -5 })).toMatchObject({ tokens: 0, costUsd: 0 });
  });
});

describe("formatFooter — single source for the status line (DRY)", () => {
  it("reproduces the historical line when no deployed URL is set", () => {
    const f = withPreviewUrl(initialFooter("feature-x", "prompt"), "http://localhost:3000");
    expect(formatFooter(f)).toBe(
      "model resolving…  ·  mode prompt  ·  $0.0000  ·  feature-x  ·  http://localhost:3000",
    );
  });

  it("shows the placeholder when there is no preview yet", () => {
    expect(formatFooter(initialFooter("main", "plan"))).toContain("(no preview yet)");
  });

  it("appends the deployed URL only once present", () => {
    const f = withDeployedUrl(initialFooter("main", "bypass"), "https://acme.sites.example");
    expect(formatFooter(f)).toContain("deployed https://acme.sites.example");
  });
});
