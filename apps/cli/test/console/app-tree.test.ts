/**
 * Additive structural coverage for the Ink app tree (app.ts). The App is a pure function returning
 * a React element built with `React.createElement` (no JSX, no hooks) — so we can assert the layout
 * (Transcript + LiveStep + Footer) and that each child is wired to the right prop WITHOUT mounting a
 * real terminal (ink-testing-library is not a dependency). The footer's rendered LINE is covered by
 * footer-format.test.ts via `formatFooter`, the single source app.ts now renders from.
 */

import { describe, expect, it } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { App } from "../../src/console/app.js";
import { initialFooter, withDeployedUrl } from "../../src/console/footer-state.js";

function childAt(el: ReactElement, i: number): ReactElement {
  const children = (el.props as { children?: unknown }).children as unknown[];
  return children[i] as ReactElement;
}

describe("App tree (structural, no terminal mount)", () => {
  it("returns a valid element composing exactly transcript + live step + footer", () => {
    const el = App({
      session: undefined as never, // App reads only lines/footer/liveStep for layout.
      footer: initialFooter("main", "prompt"),
      lines: [{ role: "system", content: "Ready." }],
      liveStep: null,
    });
    expect(isValidElement(el)).toBe(true);
    const children = (el.props as { children?: unknown }).children as unknown[];
    expect(children).toHaveLength(3);
  });

  it("wires the transcript lines, live step text, and footer state into the children props", () => {
    const footer = withDeployedUrl(initialFooter("feature-x", "accept-edits"), "https://x.sites.example");
    const lines = [
      { role: "user", content: "freshen the homepage" },
      { role: "agent", content: "done" },
    ];
    const el = App({ session: undefined as never, footer, lines, liveStep: "rendering…" });

    // child 0 = Transcript({ lines }), child 1 = LiveStep({ text }), child 2 = Footer({ footer }).
    expect((childAt(el, 0).props as { lines: unknown }).lines).toBe(lines);
    expect((childAt(el, 1).props as { text: unknown }).text).toBe("rendering…");
    expect((childAt(el, 2).props as { footer: unknown }).footer).toBe(footer);
  });

  it("passes liveStep=null through so the live step panel renders nothing", () => {
    const el = App({
      session: undefined as never,
      footer: initialFooter("main", "plan"),
      lines: [],
      liveStep: null,
    });
    expect((childAt(el, 1).props as { text: unknown }).text).toBeNull();
  });
});
