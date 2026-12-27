/**
 * PROPERTY tests for the ever.yml declarative-config helpers (ever-yml.ts).
 *
 * ever.yml is the reviewable DATA diff every `0 config`/`0 add`/`0 schedule`/`0 goal` edits, and the
 * SECURITY surface that must never let a secret VALUE land in the file (Principle 1, Principle 9 /
 * NFR-009). These helpers are pure (input never mutated); a wrong edit corrupts a user's repo. Props:
 *
 *   - READ/WRITE ROUND-TRIP: writeEverYml then readEverYml restores a plain config object.
 *   - PURITY: setDeep / withPlugin / withSchedule / withGoal never mutate the input doc.
 *   - setDeep ISOLATION: a deep set lands the value at the path and leaves untouched siblings intact.
 *   - withPlugin IDEMPOTENT + SORTED + SET: adding a plugin twice is a no-op; result is sorted & unique.
 *   - withSchedule ONE-CADENCE-PER-COMMAND: re-scheduling the same command replaces, never appends.
 *   - withGoal IDEMPOTENT SET: a duplicate objective is a no-op; order is first-seen.
 *   - withSecretRef SAFETY: a high-entropy literal is REJECTED; a name-shaped ref is accepted by name.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  readEverYml,
  writeEverYml,
  setDeep,
  withPlugin,
  withoutPlugin,
  withSchedule,
  withGoal,
  withSecretRef,
  type EverYml,
  type ScheduleEntry,
} from "../src/ever-yml.js";
import { makeTmpDir, rmTmpDir } from "./fakes.js";

const arbKey = fc.stringMatching(/^[a-zA-Z][a-zA-Z0-9_]{0,9}$/);
const arbScalar = fc.oneof(
  fc.string({ maxLength: 16 }),
  fc.integer(),
  fc.boolean(),
);
/** A JSON-safe, plain config object (flat or one-level nested) that survives a YAML round-trip. */
const arbDoc: fc.Arbitrary<EverYml> = fc.dictionary(
  arbKey,
  fc.oneof(arbScalar, fc.dictionary(arbKey, arbScalar, { maxKeys: 3 })),
  { maxKeys: 6 },
) as fc.Arbitrary<EverYml>;

const snapshot = (d: unknown) => JSON.stringify(d);

describe("ever.yml — read/write round-trip + purity", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir("ever-yml-prop-");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("ROUND-TRIP: writeEverYml then readEverYml restores the object", async () => {
    await fc.assert(
      fc.asyncProperty(arbDoc, async (doc) => {
        await writeEverYml(dir, doc);
        const read = await readEverYml(dir);
        expect(read).toEqual(doc);
      }),
      { numRuns: 100 },
    );
  });
});

describe("ever.yml — setDeep properties", () => {
  it("PURITY: setDeep never mutates the input doc", () => {
    fc.assert(
      fc.property(arbDoc, fc.array(arbKey, { minLength: 1, maxLength: 4 }), arbScalar, (doc, segs, value) => {
        const before = snapshot(doc);
        setDeep(doc, segs.join("."), value);
        expect(snapshot(doc)).toBe(before);
      }),
    );
  });

  it("ISOLATION: setDeep lands the value at the dot-path (readable back)", () => {
    fc.assert(
      fc.property(arbDoc, fc.array(arbKey, { minLength: 1, maxLength: 4 }), arbScalar, (doc, segs, value) => {
        const path = segs.join(".");
        const next = setDeep(doc, path, value);
        // descend the path in the result and confirm the leaf is exactly `value`.
        let cur: unknown = next;
        for (const s of segs) {
          expect(cur !== null && typeof cur === "object").toBe(true);
          cur = (cur as Record<string, unknown>)[s];
        }
        expect(cur).toEqual(value);
      }),
    );
  });

  it("SIBLING PRESERVATION: a single-key setDeep keeps all other top-level keys", () => {
    fc.assert(
      fc.property(arbDoc, arbKey, arbScalar, (doc, key, value) => {
        const next = setDeep(doc, key, value);
        for (const k of Object.keys(doc)) {
          if (k !== key) expect(next[k]).toEqual(doc[k]);
        }
        expect(next[key]).toEqual(value);
      }),
    );
  });

  it("empty path is a no-op clone", () => {
    fc.assert(
      fc.property(arbDoc, (doc) => {
        expect(setDeep(doc, "", "x")).toEqual(doc);
      }),
    );
  });
});

describe("ever.yml — withPlugin / withoutPlugin properties", () => {
  it("IDEMPOTENT + SORTED + SET: adding any plugin yields a sorted, unique list; re-add is a no-op", () => {
    fc.assert(
      fc.property(arbDoc, fc.array(arbKey, { maxLength: 6 }), arbKey, (doc, existing, name) => {
        const seeded = { ...doc, plugins: [...new Set(existing)] };
        const once = withPlugin(seeded, name);
        const twice = withPlugin(once, name);
        // unique
        expect(new Set(once.plugins).size).toBe(once.plugins!.length);
        // sorted
        expect(once.plugins).toEqual([...once.plugins!].sort());
        // contains the added name
        expect(once.plugins).toContain(name);
        // idempotent
        expect(twice.plugins).toEqual(once.plugins);
      }),
    );
  });

  it("withoutPlugin removes the name and add∘remove returns to the base set", () => {
    fc.assert(
      fc.property(arbDoc, fc.array(arbKey, { maxLength: 6 }), arbKey, (doc, existing, name) => {
        const base = { ...doc, plugins: [...new Set(existing)].filter((p) => p !== name).sort() };
        const removed = withoutPlugin(withPlugin(base, name), name);
        expect([...removed.plugins!].sort()).toEqual(base.plugins);
      }),
    );
  });

  it("PURITY: withPlugin never mutates the input", () => {
    fc.assert(
      fc.property(arbDoc, arbKey, (doc, name) => {
        const before = snapshot(doc);
        withPlugin(doc, name);
        expect(snapshot(doc)).toBe(before);
      }),
    );
  });
});

describe("ever.yml — withSchedule properties (one cadence per command)", () => {
  const arbEntry: fc.Arbitrary<ScheduleEntry> = fc.record({
    command: fc.string({ minLength: 1, maxLength: 20 }),
    cadence: fc.string({ minLength: 1, maxLength: 12 }),
    kind: fc.constantFrom<"named" | "interval" | "cron">("named", "interval", "cron"),
  });

  it("re-scheduling the SAME command REPLACES (never appends a second entry for it)", () => {
    fc.assert(
      fc.property(arbEntry, arbEntry, (first, second) => {
        const sameCmd: ScheduleEntry = { ...second, command: first.command };
        const doc = withSchedule(withSchedule({}, first), sameCmd);
        const forCmd = (doc.schedule ?? []).filter((s) => s.command === first.command);
        expect(forCmd).toHaveLength(1);
        expect(forCmd[0]).toEqual(sameCmd);
      }),
    );
  });

  it("scheduling DISTINCT commands keeps one entry each", () => {
    fc.assert(
      fc.property(fc.array(arbEntry, { maxLength: 8 }), (entries) => {
        let doc: EverYml = {};
        for (const e of entries) doc = withSchedule(doc, e);
        // exactly one entry per distinct command
        const commands = new Set(entries.map((e) => e.command));
        expect(doc.schedule ?? []).toHaveLength(commands.size);
        const cmdsInDoc = new Set((doc.schedule ?? []).map((s) => s.command));
        expect(cmdsInDoc).toEqual(commands);
      }),
    );
  });

  it("PURITY: withSchedule never mutates the input doc", () => {
    fc.assert(
      fc.property(arbEntry, (e) => {
        const doc: EverYml = { schedule: [] };
        const before = snapshot(doc);
        withSchedule(doc, e);
        expect(snapshot(doc)).toBe(before);
      }),
    );
  });
});

describe("ever.yml — withGoal properties (idempotent set, first-seen order)", () => {
  it("a duplicate objective is a no-op; goals stay unique in first-seen order", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ minLength: 1, maxLength: 20 }), { maxLength: 10 }), (objectives) => {
        let doc: EverYml = {};
        for (const o of objectives) doc = withGoal(doc, o);
        const goals = doc.goals ?? [];
        // unique
        expect(new Set(goals).size).toBe(goals.length);
        // contains exactly the distinct objectives, in first-seen order
        const firstSeen: string[] = [];
        for (const o of objectives) if (!firstSeen.includes(o)) firstSeen.push(o);
        expect(goals).toEqual(firstSeen);
      }),
    );
  });
});

describe("ever.yml — withSecretRef SAFETY (Principle 9 — no secret value)", () => {
  it("REJECTS a high-entropy literal secret (>40 char blob, no spaces)", () => {
    fc.assert(
      fc.property(
        arbKey,
        fc.stringMatching(/^[A-Za-z0-9+/_=-]{41,80}$/),
        (name, literal) => {
          expect(() => withSecretRef({}, name, literal)).toThrow(/Principle 9|secret/i);
        },
      ),
    );
  });

  it("ACCEPTS a name-shaped reference (short, or containing a space) and stores it by name", () => {
    fc.assert(
      fc.property(
        arbKey,
        // a reference NAME: either short (<=40) OR contains a space (clearly not a literal blob).
        fc.oneof(
          fc.stringMatching(/^[A-Za-z0-9@/_.-]{1,40}$/),
          fc.tuple(arbKey, arbKey).map(([a, b]) => `${a} ${b}`),
        ),
        (name, ref) => {
          const doc = withSecretRef({}, name, ref);
          expect(doc.env?.[name]).toBe(ref);
        },
      ),
    );
  });

  it("PURITY: withSecretRef never mutates the input on success", () => {
    fc.assert(
      fc.property(arbKey, arbKey, (name, ref) => {
        const doc: EverYml = { env: {} };
        const before = snapshot(doc);
        withSecretRef(doc, name, ref);
        expect(snapshot(doc)).toBe(before);
      }),
    );
  });
});
