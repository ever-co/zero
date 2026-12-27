/**
 * T045 — the `layout:` map is OPTIONAL and ADDITIVE: no map == today's behavior; one key changes
 * only that concept (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/layout-map-additive.test.ts
 *
 * Two additive guarantees (FR-006, NFR-002; CON-001):
 *   1. A repo with NO `layout:` override resolves EXACTLY as it does today (pure default precedence).
 *   2. Supplying a SINGLE concept override key changes ONLY that concept; every other concept stays
 *      byte-identical to the no-override resolution.
 *
 * Drives the always-on native recognizer through a scripted READ-ONLY `LayoutFsReader` over the
 * `greenfield-dotever/` fixture (a `.ever/` tree). Offline / creds-free / deterministic.
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import type { LayoutBinding, LayoutOverrides } from "../../src/onramp/layout/index.js";
import { LAYOUT_CONCEPTS } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("greenfield-dotever");

/** A stable, comparable snapshot of a binding (paths + convention + source), ignoring free-text reason. */
function snap(b: LayoutBinding | undefined): unknown {
  if (b === undefined) return undefined;
  return { paths: b.paths, convention: b.convention, source: b.source };
}

async function resolveAll(override?: LayoutOverrides): Promise<Map<string, unknown>> {
  const opts = override === undefined ? undefined : { layoutOverride: override };
  const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, opts);
  const out = new Map<string, unknown>();
  for (const concept of LAYOUT_CONCEPTS) out.set(concept, snap(chosen.resolve(concept)));
  return out;
}

describe("T045 · the layout: map is optional + additive", () => {
  it("no override === passing an empty override map (default precedence unchanged)", async () => {
    const base = await resolveAll(undefined);
    const empty = await resolveAll({});
    expect([...empty.entries()]).toEqual([...base.entries()]);
  });

  it("a single concept override changes ONLY that concept; all others stay identical", async () => {
    const base = await resolveAll(undefined);
    const overridden = await resolveAll({ memory: "data/memory/" });

    // The overridden concept differs and reflects the override (tier-1 config).
    expect(overridden.get("memory")).not.toEqual(base.get("memory"));
    expect(overridden.get("memory")).toMatchObject({
      paths: ["data/memory/"],
      source: "config",
    });

    // Every OTHER concept is byte-identical to the no-override resolution (additive).
    for (const concept of LAYOUT_CONCEPTS) {
      if (concept === "memory") continue;
      expect(overridden.get(concept)).toEqual(base.get(concept));
    }
  });
});
