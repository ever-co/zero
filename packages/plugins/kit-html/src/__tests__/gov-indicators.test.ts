/**
 * Governance render indicators: the budget-out "simplified view" badge
 * (029 #3, Decision A) + the partial-fail "incomplete / still-generating" animated-`0` mark (030,
 * Decision B). Both are SUBTLE, OPTIONAL, config-gated, disable-able, and PURE INERT HTML/CSS/SVG —
 * never a `<script>` carrying code, never an `<iframe>` (Constitution P6 / §9.4 *Scope*).
 *
 * A · a budget-exhausted Tier-2 render flagged `meta.degraded === "simplified"` ⇒ `renderHtml` emits
 *     the subtle inert indicator; `{ enabled: false }` ⇒ none; a non-degraded plan ⇒ none.
 * B · a block flagged `_generating` ⇒ `renderHtml` emits the animated-`0` indicator by DEFAULT;
 *     a configured `markup` replacement renders instead; `{ enabled: false }` ⇒ none.
 *
 * No network, model, git, or filesystem — pure render + the small standalone indicator fns.
 */

import { describe, it, expect } from "vitest";

import { renderHtml } from "../renderer/render-html.js";
import {
  renderSimplifiedIndicator,
  renderGeneratingIndicator,
  DEFAULT_SIMPLIFIED_LABEL,
  DEFAULT_GENERATING_LABEL,
} from "../renderer/indicators.js";
import type { UIPlan } from "../ir/ir-types.js";

/** A minimal valid plan; `meta`/root flags are layered per-test. Catalog ids are inert strings. */
function planWith(meta?: UIPlan["meta"], rootExtra?: Record<string, unknown>): UIPlan {
  return {
    root: { component: "Hero", props: { title: "Engineering jobs" }, ...rootExtra },
    catalogId: "kit",
    catalogVersion: "1",
    ...(meta ? { meta } : {}),
  };
}

/** Assert markup is inert: no executable <script> and no <iframe>, ever (Principle 6). */
function expectInert(html: string): void {
  // No <iframe> under any circumstance.
  expect(html).not.toMatch(/<\s*iframe/i);
  // No executable <script> (a ld+json DATA script is the only legitimate one and is not emitted here).
  expect(html).not.toMatch(/<\s*script(?![^>]*type=["']application\/ld\+json["'])/i);
}

// ---------------------------------------------------------------------------
// Decision A — the budget-out "simplified view" indicator (029 #3)
// ---------------------------------------------------------------------------

describe("Decision A — budget-out 'simplified view' indicator (kit render)", () => {
  it("emits the SUBTLE inert indicator when the served plan is flagged degraded:'simplified'", () => {
    const { html } = renderHtml(planWith({ degraded: "simplified" }));
    // The subtle status marker is present, carries the degradation kind, and the default label …
    expect(html).toContain('data-ever-indicator="simplified"');
    expect(html).toContain('data-ever-degraded="simplified"');
    expect(html).toContain('role="status"');
    expect(html).toContain(DEFAULT_SIMPLIFIED_LABEL);
    // … and is INERT (no script, no iframe). The page content still renders normally.
    expectInert(html);
    expect(html).toContain('data-ever-component="Hero"');
  });

  it("renders NOTHING for the indicator when the plan is not degraded (byte-identical default)", () => {
    const withFlag = renderHtml(planWith({ degraded: "simplified" })).html;
    const without = renderHtml(planWith()).html;
    expect(without).not.toContain("data-ever-indicator");
    expect(without).not.toContain("data-ever-degraded");
    // The undegraded render is exactly the degraded one minus the indicator block.
    expect(withFlag).not.toBe(without);
  });

  it("renders NOTHING when the indicator is DISABLED, even on a degraded plan", () => {
    const { html } = renderHtml(planWith({ degraded: "simplified" }), undefined, {
      simplifiedIndicator: { enabled: false },
    });
    expect(html).not.toContain("data-ever-indicator");
    expect(html).not.toContain("data-ever-degraded");
    // The actual content is unaffected — only the indicator was suppressed.
    expect(html).toContain('data-ever-component="Hero"');
  });

  it("honors a custom label and an inert replacement markup (configurable)", () => {
    const relabel = renderHtml(planWith({ degraded: "simplified" }), undefined, {
      simplifiedIndicator: { label: "Reduced detail" },
    }).html;
    expect(relabel).toContain("Reduced detail");
    expect(relabel).not.toContain(DEFAULT_SIMPLIFIED_LABEL);

    const replaced = renderHtml(planWith({ degraded: "simplified" }), undefined, {
      simplifiedIndicator: { markup: "<em data-mine>lite</em>" },
    }).html;
    expect(replaced).toContain("<em data-mine>lite</em>");
    expectInert(replaced);
  });

  it("the standalone renderSimplifiedIndicator fn is inert and gated", () => {
    expect(renderSimplifiedIndicator(false)).toBe(""); // not degraded → nothing
    expect(renderSimplifiedIndicator("simplified", { enabled: false })).toBe(""); // disabled → nothing
    const out = renderSimplifiedIndicator("simplified");
    expect(out).toContain('data-ever-indicator="simplified"');
    expectInert(out);
  });
});

// ---------------------------------------------------------------------------
// Decision B — the partial-fail "still-generating" indicator (030)
// ---------------------------------------------------------------------------

describe("Decision B — partial-fail 'incomplete/still-generating' indicator (kit render)", () => {
  it("emits the animated-`0` indicator by DEFAULT on a flagged-incomplete block", () => {
    const { html } = renderHtml(planWith(undefined, { _generating: true }));
    // The block itself is marked, and the indicator (a pure inert CSS/SVG animated `0`) is attached.
    expect(html).toContain('data-ever-generating="true"');
    expect(html).toContain('data-ever-indicator="generating"');
    // The animated `0`: an inert <style> keyframes + an <svg> brand mark — NO script, NO iframe.
    expect(html).toContain("@keyframes ever-gen-pulse");
    expect(html).toMatch(/<svg[^>]*class="ever-gen-mark"/);
    expect(html).toContain(DEFAULT_GENERATING_LABEL);
    expectInert(html);
  });

  it("renders a CONFIGURED replacement instead of the default `0` (replaceable)", () => {
    const { html } = renderHtml(planWith(undefined, { _generating: true }), undefined, {
      generatingIndicator: { markup: "<b data-spinner>…</b>" },
    });
    expect(html).toContain("<b data-spinner>…</b>");
    // The default animated `0` is NOT present when a replacement is supplied.
    expect(html).not.toContain("ever-gen-mark");
    expect(html).not.toContain("@keyframes ever-gen-pulse");
    // Still flagged + still inert.
    expect(html).toContain('data-ever-indicator="generating"');
    expectInert(html);
  });

  it("renders NOTHING when DISABLED → silent, the prior skeleton-only behavior", () => {
    const { html } = renderHtml(planWith(undefined, { _generating: true }), undefined, {
      generatingIndicator: { enabled: false },
    });
    expect(html).not.toContain('data-ever-indicator="generating"');
    // The block's own content still renders; only the indicator was suppressed. The data-attr marker
    // on the block remains (inert metadata) — the OPTIONAL INDICATOR is what the toggle governs.
    expect(html).toContain('data-ever-component="Hero"');
  });

  it("renders NOTHING for an UNFLAGGED block (byte-identical default)", () => {
    const flagged = renderHtml(planWith(undefined, { _generating: true })).html;
    const plain = renderHtml(planWith()).html;
    expect(plain).not.toContain("data-ever-generating");
    expect(plain).not.toContain("data-ever-indicator");
    expect(flagged).not.toBe(plain);
  });

  it("the standalone renderGeneratingIndicator fn is inert, gated, and animated by default", () => {
    expect(renderGeneratingIndicator(false)).toBe(""); // not flagged → nothing
    expect(renderGeneratingIndicator(true, { enabled: false })).toBe(""); // disabled → nothing
    const out = renderGeneratingIndicator(true);
    expect(out).toContain('data-ever-indicator="generating"');
    expect(out).toContain("@keyframes ever-gen-pulse");
    expect(out).toContain("<svg");
    expectInert(out);
  });

  it("neutralizes the </style> / </template> close sequences in replacement markup (no carriage breakout)", () => {
    // Replacement markup's own inertness is the author's responsibility (documented), but the kit
    // still NEUTRALIZES the close sequences that would let it escape the kit's inert <style>/<template>
    // carriages — so an inlined `</style>`/`</template>` cannot break out.
    const out = renderGeneratingIndicator(true, {
      markup: "</style></template><span data-author>spin</span>",
    });
    expect(out).not.toMatch(/<\/style>/i);
    expect(out).not.toMatch(/<\/template>/i);
    // The neutralized, escaped forms are present, and the author content rides inside the inert wrapper.
    expect(out).toContain("<\\/style");
    expect(out).toContain("<\\/template");
    expect(out).toContain("<span data-author>spin</span>");
    expect(out).toContain('data-ever-indicator="generating"');
  });
});
