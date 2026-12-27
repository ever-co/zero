/**
 * @ever-zero/plugin-ui — REAL tests for the remaining project-html node-kind serializers (project-html.ts):
 * the INTERNAL button-link arm (safeInternalHref, no rel/target) and the console-v2-panel inert slot.
 * `projectDashboardHtml` accepts a node array directly, so these drive the exact serializer cases.
 */

import { describe, expect, it } from "vitest";
import { projectDashboardHtml, safeInternalHref } from "../src/render/project-html.js";
import { RenderTier, type RenderedView } from "../src/render/render-dashboard.js";
import type { DashboardNode } from "../src/render/kit/catalog.js";

function view(nodes: DashboardNode[]): RenderedView {
  return { route: "/x", title: "X", tier: RenderTier.Cached, nodes };
}

describe("project-html — internal button-link + console-v2-panel serializers", () => {
  it("serializes an INTERNAL button-link via safeInternalHref (no rel/target, escaped label)", () => {
    const html = projectDashboardHtml(
      view([
        {
          kind: "button-link",
          href: "/projects/p",
          label: "Open <p>",
          variant: "primary",
          external: false,
        } as unknown as DashboardNode,
      ]),
    );
    expect(html).toContain('class="button-link button-primary"');
    expect(html).toContain('href="/projects/p"');
    expect(html).not.toContain('rel="noreferrer"'); // internal -> no new-tab rel
    expect(html).toContain("Open &lt;p&gt;"); // label escaped
  });

  it("serializes a console-v2-panel as an inert slot carrying only the panel id (no data markup)", () => {
    const html = projectDashboardHtml(
      view([{ kind: "console-v2-panel", panel: "terminal" } as unknown as DashboardNode]),
    );
    expect(html).toContain('class="console-v2-panel"');
    expect(html).toContain('data-panel="terminal"');
  });

  it("safeInternalHref keeps a root-relative path and rejects an absolute/scheme href", () => {
    expect(safeInternalHref("/projects/p")).toBe("/projects/p");
    // A non-root-relative or scheme href is neutralized.
    expect(safeInternalHref("https://evil.example/x")).toBe("#");
    expect(safeInternalHref("javascript:alert(1)")).toBe("#");
  });

  it("drops an unknown node kind to empty markup (the exhaustive default arm)", () => {
    // An unrecognized kind (TS-invalid but runtime-possible) is emitted as '' — never untyped markup.
    const html = projectDashboardHtml(
      view([{ kind: "totally-unknown-kind" } as unknown as DashboardNode]),
    );
    // The unknown node contributes no markup; the document still renders its shell.
    expect(html).not.toContain("totally-unknown-kind");
    expect(typeof html).toBe("string");
  });
});
