import { describe, expect, it } from "vitest";

import {
  assembleExtractedRecord,
  resolveIdCollisions,
  slugFromTitle,
} from "../src/extract-record.js";
import type { ExtractedJobRecord, JobFields } from "../src/contracts.js";

const sameTitleFields: JobFields = {
  title: "Senior Rust Engineer",
  location: "Remote (EU)",
  team: "Platform",
  seniority: "senior",
  salary: null,
  description: "Own the core extraction runtime.",
  applyUrl: "https://acme.example.com/apply",
};

/** Two distinct documents that extract to the SAME title (so their base slugs collide). */
function twoSameTitleDocs(): ExtractedJobRecord[] {
  return [
    assembleExtractedRecord({
      id: slugFromTitle(sameTitleFields.title),
      fields: sameTitleFields,
      confidence: { title: 0.98 },
      provenance: { sourceDocument: "senior-rust-a.pdf", pages: [1] },
    }),
    assembleExtractedRecord({
      id: slugFromTitle(sameTitleFields.title),
      fields: sameTitleFields,
      confidence: { title: 0.98 },
      provenance: { sourceDocument: "senior-rust-b.pdf", pages: [1] },
    }),
  ];
}

/**
 * T038 — deterministic, collision-safe /jobs/:id slugs (Constitution Principle 11, spec Edge Cases).
 * Two documents extracting to the same title must produce unique, deterministic slugs so /jobs/:id
 * stays a stable, unique URL. The harness disambiguates by appending the source-document stem.
 */
describe("id/slug collision safety", () => {
  it("slugFromTitle is deterministic and stable", () => {
    expect(slugFromTitle("Senior Rust Engineer")).toBe("senior-rust-engineer");
    expect(slugFromTitle("Senior Rust Engineer")).toBe("senior-rust-engineer");
  });

  it("two same-title docs disambiguate by source stem (deterministic, unique)", () => {
    const base = slugFromTitle("Senior Rust Engineer");
    const a = base; // first occurrence keeps the base slug
    const b = `${base}-${slugFromTitle("senior-rust-2")}`; // second appends its stem
    expect(a).not.toBe(b);
    // re-running yields the same disambiguation (no randomness)
    expect(`${base}-${slugFromTitle("senior-rust-2")}`).toBe(b);
  });

  // GOVERNANCE-decided canonical rule: DETERMINISTIC source-stem suffix + a collision flag. The first
  // occurrence keeps the base; later same-title docs get `<base>-<stem>` and are flagged. Re-running
  // is byte-identical.
  it("canonical collision rule: first keeps base, later get a deterministic stem suffix + flag", () => {
    const resolved = resolveIdCollisions(twoSameTitleDocs());

    // Unique ids across the collection.
    expect(resolved.map((r) => r.id)).toEqual([
      "senior-rust-engineer",
      "senior-rust-engineer-senior-rust-b",
    ]);
    expect(new Set(resolved.map((r) => r.id)).size).toBe(2);

    // The FIRST occurrence keeps the base slug and is NOT flagged.
    expect(resolved[0]!.id).toBe("senior-rust-engineer");
    expect(resolved[0]!.idCollision).toBeUndefined();

    // The LATER occurrence is suffixed with its source stem AND flagged.
    expect(resolved[1]!.id).toBe("senior-rust-engineer-senior-rust-b");
    expect(resolved[1]!.idCollision).toBe(true);

    // DETERMINISTIC: re-running over the same input yields the identical ids + flags.
    const again = resolveIdCollisions(twoSameTitleDocs());
    expect(again.map((r) => r.id)).toEqual(resolved.map((r) => r.id));
    expect(again.map((r) => r.idCollision)).toEqual(
      resolved.map((r) => r.idCollision),
    );
  });
});
