/**
 * T024 — `detect(...)` over the same fixture yields a byte-identical resolution across calls
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/determinism.test.ts
 *
 * Recognition is DETERMINISTIC (NFR-003): `detect(...)` over the same fixture (+ same override map)
 * yields the same per-concept bindings, the same `detected` convention list, and the same merge/
 * precedence outcomes across repeated calls. We assert structural equality of the resolved bindings
 * for every concept across two independent runs.
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver, LAYOUT_CONCEPTS } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const FIXTURES = ["greenfield-dotever", "root-conventions", "dual-dotever-and-root"] as const;

describe("T024 · detect() is deterministic across repeated runs", () => {
  for (const name of FIXTURES) {
    it(`${name}/ resolves identically twice (detected + every concept binding)`, async () => {
      const root = fixtureRoot(name);
      const a = await createLayoutResolver(realFsReader(root)).detect(root, {
        runtimePluginEnabled: true,
      });
      const b = await createLayoutResolver(realFsReader(root)).detect(root, {
        runtimePluginEnabled: true,
      });
      expect([...a.detected].sort()).toEqual([...b.detected].sort());
      for (const c of LAYOUT_CONCEPTS) {
        expect(a.chosen.resolve(c)).toEqual(b.chosen.resolve(c));
        expect(a.chosen.locate(c)).toEqual(b.chosen.locate(c));
      }
    });
  }
});
