/**
 * @ever-zero/deploy-node — unit tests over the host-independent DIFF-CLASSIFICATION policy (feature 031,
 * §15.4 Table 39 / contracts/classification-policy.md).
 *
 * These exercise the PURE `classify` / `decideAction` / `decide` functions in `./watch-contract.ts`
 * directly (no transport, no I/O) — the heart of the v2 watch feature: a push's changed-file list →
 * exactly one `DiffClass` → exactly one tier-aware `ReRenderAction`. The same policy ships in every
 * deploy-* package and MUST be identical (FR-008, NFR-001); the per-target transport is tested
 * separately in `watch-edge.test.ts`.
 *
 * Covered acceptance behavior (spec 031):
 *   - Row 1 content-only → revalidate, PRECISE tags/paths keyed off dataVersion (FR-005, FR-007).
 *   - Row 2 structural (each trigger: ever.yml, kit, instructions, skills, traffic hot-set, new-route)
 *     → rebake (FR-006); §8.1 hot-set shift; the `.ever/` safety default (research D2).
 *   - Row 3 mixed (content + structural) → escalate to structural → rebake (FR-020).
 *   - Coarse fallback when the dependency graph is unknown — over-invalidate, never under (research D4).
 *   - `decideAction` emits the Deploy Hook BY NAME, never an inlined URL (FR-014).
 *   - Same head SHA ⇒ same action (idempotent input→output, NFR-007).
 */

import { describe, expect, it } from "vitest";

import {
  classify,
  decide,
  decideAction,
  type DiffClassification,
  type PushEvent,
  type RebakeAction,
  type RevalidateAction,
  type RouteDependencyGraph,
  type WatchSecrets,
} from "./watch-contract.js";

// --- fakes (pure, no IO) ------------------------------------------------------

/** Known graph: `content/about.md` grounds `/about`; `content/blog/post.md` grounds `/blog/post`. */
function knownDeps(): RouteDependencyGraph {
  return {
    routesForDataKey: (key) =>
      key === "content/about.md"
        ? ["/about"]
        : key === "content/blog/post.md"
          ? ["/blog/post"]
          : [],
    isKnownFor: () => true,
  };
}

/** Unknown/stale graph → forces the coarse path fallback (research D4). */
function unknownDeps(): RouteDependencyGraph {
  return {
    routesForDataKey: () => {
      throw new Error("routesForDataKey must NOT be consulted when the graph is unknown");
    },
    isKnownFor: () => false,
  };
}

const SECRETS: WatchSecrets = {
  bypassTokenRef: "EVER_REVALIDATE_BYPASS_TOKEN",
  deployHookUrlRef: "EVER_DEPLOY_HOOK_URL",
};

interface PushOverrides {
  readonly headSha?: string;
  readonly ref?: string;
  readonly repo?: PushEvent["repo"];
  readonly files?: Partial<PushEvent["files"]>;
}

function push(over: PushOverrides = {}): PushEvent {
  return {
    headSha: over.headSha ?? "sha0",
    ref: over.ref ?? "refs/heads/main",
    repo: over.repo ?? { owner: "acme", name: "site-data" },
    files: {
      added: over.files?.added ?? [],
      modified: over.files?.modified ?? [],
      removed: over.files?.removed ?? [],
    },
  };
}

// --- Row 1: content-only → content -------------------------------------------

describe("classify — content-only change to an existing route (Table 39 row 1)", () => {
  it("is `content` with the touched route + precise changed data key", () => {
    const c = classify(push({ files: { modified: ["content/about.md"] } }), knownDeps());
    expect(c.class).toBe("content");
    expect(c.touchedRoutes).toEqual(["/about"]);
    expect(c.changedDataKeys).toEqual(["content/about.md"]);
    expect(c.structuralReasons).toBeUndefined();
  });

  it("counts added + modified + removed content files (all three buckets)", () => {
    const c = classify(
      push({
        files: {
          added: ["content/blog/post.md"],
          modified: ["content/about.md"],
          removed: [],
        },
      }),
      knownDeps(),
    );
    expect(c.class).toBe("content");
    expect(new Set(c.touchedRoutes)).toEqual(new Set(["/about", "/blog/post"]));
    expect(new Set(c.changedDataKeys)).toEqual(
      new Set(["content/about.md", "content/blog/post.md"]),
    );
  });

  it("normalises a removed content file the same as an added/modified one", () => {
    const c = classify(push({ files: { removed: ["content/about.md"] } }), knownDeps());
    expect(c.class).toBe("content");
    expect(c.touchedRoutes).toEqual(["/about"]);
  });
});

// --- Row 2: structural triggers (each path → signal) -------------------------

describe("classify — structural triggers (Table 39 row 2 / path→signal mapping)", () => {
  const cases: ReadonlyArray<[string, string]> = [
    ["ever.yml", "ever.yml"],
    ["ever.yaml", "ever.yml"],
    [".ever/kit/theme.css", "kit-asset"],
    [".ever/instructions/tone.md", "instructions"],
    [".ever/skills/search.md", "skills"],
    [".ever/traffic/summary.json", "hot-set-shift"],
  ];

  for (const [file, reason] of cases) {
    it(`treats ${file} as structural (${reason})`, () => {
      const c = classify(push({ files: { modified: [file] } }), knownDeps());
      expect(c.class).toBe("structural");
      expect(c.structuralReasons).toContain(reason);
    });
  }

  it("a content file under a route the graph does NOT know is a new-route (structural)", () => {
    const c = classify(push({ files: { added: ["content/pricing.md"] } }), knownDeps());
    expect(c.class).toBe("structural");
    expect(c.structuralReasons).toContain("new-route");
  });

  it("a non-content, non-recognised top-level file is a new-route (structural)", () => {
    const c = classify(push({ files: { added: ["README.md"] } }), knownDeps());
    expect(c.class).toBe("structural");
    expect(c.structuralReasons).toContain("new-route");
  });

  it("dedupes repeated structural reasons", () => {
    const c = classify(
      push({ files: { modified: [".ever/skills/a.md", ".ever/skills/b.md"] } }),
      knownDeps(),
    );
    expect(c.structuralReasons).toEqual(["skills"]);
  });
});

// --- Row 3: mixed escalates to structural (FR-020) ---------------------------

describe("classify — mixed commit escalates to structural (Table 39 row 3, FR-020)", () => {
  it("content + ever.yml in one push is `mixed`", () => {
    const c = classify(
      push({ files: { modified: ["content/about.md", "ever.yml"] } }),
      knownDeps(),
    );
    expect(c.class).toBe("mixed");
    expect(c.structuralReasons).toContain("ever.yml");
    // The content portion is still tracked (touched routes / data keys recorded).
    expect(c.touchedRoutes).toContain("/about");
    expect(c.changedDataKeys).toContain("content/about.md");
  });

  it("any structural signal forces escalation — the cheap path is never silently chosen", () => {
    const c = classify(
      push({
        files: {
          modified: ["content/about.md", "content/blog/post.md", ".ever/instructions/x.md"],
        },
      }),
      knownDeps(),
    );
    expect(c.class).toBe("mixed");
  });
});

// --- Coarse fallback when dependency graph is unknown (research D4) -----------

describe("classify — coarse fallback over-invalidates when the graph is unknown (research D4)", () => {
  it("maps content/about.md → /about without consulting routesForDataKey", () => {
    const c = classify(push({ files: { modified: ["content/about.md"] } }), unknownDeps());
    expect(c.class).toBe("content");
    expect(c.touchedRoutes).toEqual(["/about"]);
  });

  it("maps a nested content file to its nearest section prefix (over-invalidate)", () => {
    const c = classify(push({ files: { modified: ["content/blog/post.md"] } }), unknownDeps());
    expect(c.touchedRoutes).toEqual(["/blog"]); // section, not the exact /blog/post — coarse
  });

  it("maps content/index.md (and bare content root) → /", () => {
    const c = classify(push({ files: { modified: ["content/index.md"] } }), unknownDeps());
    expect(c.touchedRoutes).toEqual(["/"]);
  });
});

// --- decideAction / decide: tier-aware action selection ----------------------

describe("decideAction — content → revalidate, precise + keyed off dataVersion (FR-005/FR-007)", () => {
  it("emits one data:<key> tag per changed key and a path per touched route", () => {
    const p = push({ headSha: "v1", files: { modified: ["content/about.md"] } });
    const action = decide(p, knownDeps(), SECRETS) as RevalidateAction;
    expect(action.kind).toBe("revalidate");
    expect(action.tags).toEqual(["data:content/about.md"]);
    expect(action.paths).toEqual(["/about"]);
    expect(action.dataVersion).toBe("v1"); // precise against the cache-key data-version (§10)
  });

  it("never yields a blanket purge for a single content edit (tags+paths non-empty)", () => {
    const p = push({ files: { modified: ["content/about.md"] } });
    const action = decide(p, knownDeps(), SECRETS) as RevalidateAction;
    expect(action.tags.length + action.paths.length).toBeGreaterThan(0);
  });
});

describe("decideAction — structural | mixed → rebake by name (FR-006, FR-014, FR-020)", () => {
  it("structural push → rebake referencing the Deploy Hook BY NAME (never a URL)", () => {
    const p = push({ headSha: "deadbeef", files: { modified: ["ever.yml"] } });
    const action = decide(p, knownDeps(), SECRETS) as RebakeAction;
    expect(action.kind).toBe("rebake");
    expect(action.deployHookRef).toBe(SECRETS.deployHookUrlRef);
    expect(action.deployHookRef).not.toMatch(/^https?:/);
    expect(action.forSha).toBe("deadbeef");
  });

  it("mixed push escalates to rebake (highest-cost action wins, FR-020)", () => {
    const p = push({ files: { modified: ["content/about.md", "ever.yml"] } });
    const klass: DiffClassification = classify(p, knownDeps());
    expect(klass.class).toBe("mixed");
    expect(decideAction(p, klass, SECRETS).kind).toBe("rebake");
  });
});

// --- idempotence (NFR-007) ---------------------------------------------------

describe("decide — same head SHA yields the same action (idempotent input→output, NFR-007)", () => {
  it("two identical pushes produce deep-equal actions", () => {
    const p = push({ headSha: "same", files: { modified: ["content/about.md"] } });
    expect(decide(p, knownDeps(), SECRETS)).toEqual(decide(p, knownDeps(), SECRETS));
  });
});
