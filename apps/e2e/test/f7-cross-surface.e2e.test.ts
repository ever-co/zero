/**
 * F7 — the CROSS-SURFACE bi-modal proof: ONE on-disk data repo, consumed by the MCP and GraphQL
 * protocol surfaces through their REAL creds-free default readers, serves the SAME grounded
 * records — byte-identical after normalization — and the REAL kit-html engine projects those same
 * records to genuine HTML.
 *
 * Until now each surface proved this in isolation against its own fixture; this is the single
 * test that pins the surfaces to EACH OTHER (an agent over MCP, an app over GraphQL, and a human
 * over HTML all see one truth — Principle 2 / FR-010), with no mocks anywhere in the read path.
 */

import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { localDataRepoResolver } from "@ever-zero/proto-mcp";
import { localDataRepoReader } from "@ever-zero/proto-graphql";
import { nodeFromCore, renderHtml, type UIPlan } from "@ever-zero/kit-html";
import type { PlanNode } from "@ever-zero/core";

/* ---- ONE real on-disk data repo, shared by every surface ------------------------------------ */

let root: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "ever-f7-data-"));
  const jobs = path.join(root, "jobs");
  await fs.mkdir(jobs, { recursive: true });
  await fs.writeFile(
    path.join(jobs, "robotics-engineer.json"),
    JSON.stringify({ title: "Robotics Engineer", team: "robotics", location: "remote" }),
    "utf8",
  );
  await fs.writeFile(
    path.join(jobs, "ml-researcher.md"),
    "---\ntitle: ML Researcher\nteam: ml\nlocation: nyc\n---\nWork on grounded retrieval.\n",
    "utf8",
  );
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/** Normalize a surface's record set to the SHARED grounded fields, order-stable. */
const normalize = (records: ReadonlyArray<Record<string, unknown>>): string =>
  JSON.stringify(
    records
      .map((r) => ({ title: r.title, team: r.team, location: r.location }))
      .sort((a, b) => String(a.title).localeCompare(String(b.title))),
  );

describe("F7 · one data repo → MCP + GraphQL + kit-html serve the SAME truth", () => {
  it("MCP and GraphQL read byte-identical normalized records from the shared repo", async () => {
    const mcpPlan = await localDataRepoResolver({ root }).resolve({ collection: "jobs" });
    const gqlRows = await localDataRepoReader({ root }).read("jobs");

    expect(mcpPlan.records ?? []).toHaveLength(2);
    expect(gqlRows).toHaveLength(2);
    // Byte-identical normalized truth across the two machine surfaces.
    expect(normalize(mcpPlan.records ?? [])).toBe(normalize(gqlRows));
    // And the SAME equality filter narrows both to the same single record.
    const mcpFiltered = await localDataRepoResolver({ root }).resolve({
      collection: "jobs",
      filter: { team: "ml" },
    });
    const gqlFiltered = await localDataRepoReader({ root }).read("jobs", { team: "ml" });
    expect(normalize(mcpFiltered.records ?? [])).toBe(normalize(gqlFiltered));
    expect(gqlFiltered).toHaveLength(1);
  });

  it("the REAL kit-html engine projects the same shared records into genuine inert HTML", async () => {
    const rows = await localDataRepoReader({ root }).read("jobs");
    // A minimal catalog-agnostic core plan listing the grounded records (the §11 list shape):
    // PlanNode = { type, props, children? }; the kit's generic fallback renders props.title text.
    const ir: PlanNode = {
      type: "Section",
      props: { title: "Open roles" },
      children: rows.map((r) => ({
        type: "Card",
        props: { title: `${String(r.title)} — ${String(r.team)} (${String(r.location)})` },
      })),
    };
    const uiPlan: UIPlan = {
      root: nodeFromCore(ir),
      catalogId: "ever.kit-html.default",
      catalogVersion: "1.0.0",
    };
    const { html } = renderHtml(uiPlan);

    // Genuine kit-html output carrying the SAME grounded truth the machine surfaces serve.
    expect(html).toContain("Robotics Engineer");
    expect(html).toContain("ML Researcher");
    expect(html).toMatch(/<[a-z]/); // real markup, not a serialized object
  });
});
