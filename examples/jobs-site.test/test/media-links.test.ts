import { describe, expect, it } from "vitest";

// The REAL runtime link machinery — the same `ManifestResolver` + `enforceLinkIntegrity` the §11
// integrity feature ships (NOT a bespoke example check). Resolving a `[[link]]` to a route the real
// manifest accepts ties FR-006 into the genuine link-integrity feature.
import {
  ManifestResolver,
  enforceLinkIntegrity,
  type RenderPlan,
  type RouteManifest,
} from "@ever-zero/runtime";

import { deterministicExtractor } from "../src/seams/extractor.js";
import { resolveWikiLinks, slugFromTitle } from "../src/extract-record.js";

/**
 * CR-3 (spec 033 FR-006) — media pull-in + cross-reference `[[links]]` during extraction.
 *
 * The extractor previously ignored `![alt](media)` images and `[[Target]]` wiki-links entirely:
 * `assembleExtractedRecord` ACCEPTED `media`/`links` but nothing ever populated them (no fixture
 * exercised `[[ ]]`). This suite pins the now-implemented behavior end to end on the REAL paths:
 *   1. the deterministic extractor pulls `media` (image refs) + raw `links` (`[[Target]]`) out of a
 *      document, deterministically + de-duplicated;
 *   2. `resolveWikiLinks` resolves a `[[Senior Rust Engineer]]` reference to the internal route
 *      `/jobs/senior-rust` against the known record slugs, and surfaces an unknown target as an
 *      unresolved-link diagnostic (never a silently-dangling link);
 *   3. the resolved route validates against the REAL `@ever-zero/runtime` route manifest via the REAL
 *      `enforceLinkIntegrity` (FR-006 tied into the §11 link-integrity feature), while a dangling
 *      link is dropped — proving the resolution produces a genuinely manifest-valid route.
 */

// A job document that references ANOTHER job by `[[Senior Rust Engineer]]` and embeds an image. The
// deterministic reader works on decoded text (the same way extractor.test.ts drives it), so the
// fixture is the document's text layer — exactly what the PDF/Markdown extractor would hand the seam.
const DOC_WITH_REFS = [
  "Staff Site Reliability Engineer",
  "Location: Remote (EU)",
  "Team: Platform",
  "Seniority: staff",
  "Apply: https://acme.example.com/apply/staff-sre",
  "You will partner closely with the author of the [[Senior Rust Engineer]] role on the core",
  "extraction runtime, and you should be comfortable with the systems they own.",
  "![office](media/berlin-office.png)",
  "See also our [[Backend Engineer]] opening and an [[Unknown Role We Do Not Have]].",
  "![team photo](https://cdn.acme.example.com/team.jpg)",
].join("\n");

describe("CR-3 · media + [[links]] extraction (FR-006)", () => {
  it("the deterministic extractor pulls media refs + raw [[link]] targets, deterministically", () => {
    const a = deterministicExtractor.extract(DOC_WITH_REFS);
    const b = deterministicExtractor.extract(DOC_WITH_REFS);
    expect(a).toEqual(b); // reproducible (NFR-005)

    // Both media image references are captured, in document order.
    expect(a.media).toEqual(["media/berlin-office.png", "https://cdn.acme.example.com/team.jpg"]);

    // All three [[Target]] wiki-links are captured as RAW inner text, in order, de-duplicated.
    expect(a.links).toEqual([
      "Senior Rust Engineer",
      "Backend Engineer",
      "Unknown Role We Do Not Have",
    ]);
  });

  it("a document with no media/links carries neither field (additive — prior result unchanged)", () => {
    const plain = ["Growth Marketer", "Drive our growth funnel."].join("\n");
    const r = deterministicExtractor.extract(plain);
    expect(r.media).toBeUndefined();
    expect(r.links).toBeUndefined();
  });

  it("resolveWikiLinks maps a known [[Target]] to /jobs/<slug> and flags an unknown one", () => {
    const { links } = deterministicExtractor.extract(DOC_WITH_REFS);
    // The collection known to the resolver (the two seed Markdown jobs + the senior-rust extract).
    const knownSlugs = new Set(
      ["Senior Rust Engineer", "Backend Engineer", "Design Lead"].map(slugFromTitle),
    );

    const { resolved, unresolved } = resolveWikiLinks(links, knownSlugs);
    expect(resolved).toEqual(["/jobs/senior-rust-engineer", "/jobs/backend-engineer"]);
    // The non-existent target is surfaced as a diagnostic, never emitted as a dangling link.
    expect(unresolved).toEqual(["Unknown Role We Do Not Have"]);
  });

  it("a resolved [[link]] validates against the REAL route manifest (enforceLinkIntegrity, §11)", () => {
    const { links } = deterministicExtractor.extract(DOC_WITH_REFS);
    const knownSlugs = new Set(["Senior Rust Engineer", "Backend Engineer"].map(slugFromTitle));
    const { resolved } = resolveWikiLinks(links, knownSlugs);

    // The REAL §11 route manifest for the jobs site: the index + the parameterized detail route.
    const manifest: RouteManifest = {
      version: "1",
      routes: [
        { pattern: "/jobs", parameterized: false },
        { pattern: "/jobs/:id", parameterized: true },
      ],
    };
    const resolver = new ManifestResolver(manifest);

    // Build a plan that emits the resolved internal link PLUS a deliberately dangling one, and run
    // the REAL integrity gate. The resolved route must be kept (it matches /jobs/:id); the dangling
    // /careers/... must be dropped — proving resolveWikiLinks produced a genuinely valid route.
    const plan: RenderPlan = {
      ir: { type: "Page", props: {}, children: [] } as unknown as RenderPlan["ir"],
      provenance: [],
      links: [
        ...resolved.map((toRoute) => ({ toRoute, resolved: false })),
        { toRoute: "/careers/does-not-exist", resolved: false },
      ],
    };

    const report = enforceLinkIntegrity(plan, resolver);
    expect(report.resolved).toEqual(expect.arrayContaining(["/jobs/senior-rust-engineer"]));
    expect(report.resolved).not.toContain("/careers/does-not-exist");
    expect(report.dropped).toEqual(["/careers/does-not-exist"]);
    // The healed plan carries only manifest-valid links, each marked resolved (FR-019).
    expect(report.plan.links.every((l) => l.resolved)).toBe(true);
    expect(report.plan.links.map((l) => l.toRoute)).not.toContain("/careers/does-not-exist");
  });
});
