/** 058 FR-026–029. The planner arranges references. The page belongs to its publisher. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderedHost } from "./rendered-host.js";
import { project } from "../../../plugins/kit-html/src/engine/project.js";
import { planGroundedPage, type PageBrief, type PageLayout } from "../../src/index.js";

const { brief, layout, bad }: { brief: PageBrief; layout: PageLayout; bad: unknown[] } =
  JSON.parse(readFileSync(new URL("./grounded-v1.json", import.meta.url), "utf8"));

describe("grounded page planning", () => {
  it("binds a snapshot, sends only labels and preserves every approved item", async () => {
    const input = structuredClone(brief);
    const result = await planGroundedPage(input, { planner: async ({ prompt, schema }) => {
      expect(JSON.parse(prompt.split("\n")[1]!)).toEqual({
        purpose: brief.purpose, sections: brief.sections.map(({ formats, hint, id }) => ({ formats, hint, id })),
      });
      expect(JSON.stringify({ prompt, schema })).not.toMatch(/R-7819|Réservations|script>|At the desk/);
      expect(schema.properties.sections.items.properties.id.enum).toEqual(["services", "pickup", "hours"]);
      Object.assign(input.sections[1]!, { items: ["changed"], formats: [] });
      return layout;
    } });
    expect(result).toEqual(await planGroundedPage(brief, { layout }));
    const html = project(result.plan, "human-html").body;
    expect(html).toContain("<ol ");
    expect(html).toContain("<ul ");
    expect(html.match(/<li data-ever-item>/g)).toHaveLength(4);
    expect(html.indexOf("R-7819")).toBeLessThan(html.indexOf("At the desk"));
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/changed|<script>/);
    expect(JSON.parse(project(result.plan, "agent-json").body)).toEqual(result.plan);
    expect(project(result.plan, "agent-markdown").body).toContain("Show code R-7819.");
  });

  it("rejects all invalid and stale decisions on both paths", async () => {
    for (const raw of bad) {
      await expect(planGroundedPage(brief, { layout: raw })).rejects.toThrow("Invalid grounded page");
      await expect(planGroundedPage(brief, { planner: async () => raw })).rejects.toThrow("Invalid grounded page");
    }
    const current = structuredClone(brief);
    Object.assign(current.sections[0]!, { formats: ["paragraphs"] });
    await expect(planGroundedPage(current, { layout })).rejects.toThrow("Invalid grounded page");
  });

  it("checks input before planning, including scalar values and UTF-8 bytes", async () => {
    const section = brief.sections[0]!;
    const planner = vi.fn(async () => layout);
    for (const invalid of [
      { extra: 1 }, { title: " " }, { title: "x\r" }, { title: "\ud800" }, { title: "é".repeat(129) },
      { sections: [] }, { sections: [section, section] }, { sections: Array(33).fill(section) },
      ...[{ items: Array(13).fill("a") }, { id: "Upper" }, { id: "x\n" }, { formats: ["steps","steps"] },
        { hint: "a".repeat(257) }, { items: ["b".repeat(4097)] }].map(s => ({ sections: [{ ...section, ...s }] })),
      { sections: ["a","b"].map(id => ({ ...section, id, items: Array(8).fill("a".repeat(4096)) })) },
    ]) {
      await expect(planGroundedPage({ ...brief, ...invalid } as PageBrief, { planner })).rejects.toThrow("Invalid grounded page");
    }
    expect(planner).not.toHaveBeenCalled();
  });

  it("redacts failures and discards results after cancellation", async () => {
    const abort = new AbortController();
    const planner = vi.fn(async () => { abort.abort("secret"); return layout; });
    await expect(planGroundedPage(brief, { planner }, abort.signal)).rejects.toMatchObject({ name: "AbortError" });
    await expect(planGroundedPage(brief, { planner }, abort.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(planner).toHaveBeenCalledTimes(1);
    await expect(planGroundedPage(brief, { planner: async () => { throw Error("secret"); } }))
      .rejects.toMatchObject({ message: "Invalid grounded page" });
  });
});

it("serves a private pickup page and exports only a separate public brief", async () => {
  const personal = await planGroundedPage(brief, { layout });
  const reader = renderedHost({
    plan: personal.plan,
    routes: [{ pattern: "/workspace/:team", access: "private", layouts: [] }],
  }, "blue");
  const res = await reader.handle(new Request("https://library.invalid/workspace/blue"));
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(await res.text()).toContain("R-7819");
  expect((await reader.handle(new Request("https://library.invalid/workspace/red"))).status).toBe(403);
  await expect(reader.exportStaticFiles(["/workspace/blue"])).rejects.toThrow();

  const published = await planGroundedPage({
    ...brief, sections: brief.sections.map(s => s.id === "pickup" ? { ...s, items: ["Show your card."] } : s),
  }, { layout });
  const site = renderedHost({ plan: published.plan, routes: [{ pattern: "/", access: "public", layouts: [] }] });
  const files = await site.exportStaticFiles(["/"]);
  expect(Object.keys(files).sort()).toEqual(["index.html", "index.json", "index.md"]);
  for (const body of Object.values(files)) {
    expect(body).toContain("Show your card.");
    expect(body).not.toContain("R-7819");
  }
});
