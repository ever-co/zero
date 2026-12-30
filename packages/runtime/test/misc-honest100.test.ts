/**
 * Branch coverage for the last scattered real-logic arms:
 *
 *   - shadow/branch.ts: defaultRouteKey's invalid-URL catch, the origin-probe throw → fail-safe to
 *     last-good, and the Ever Zero-render throw on a cut-over route → R4 last-good (never a raw 5xx).
 *   - traffic/write-back.ts: fileUrlToPath's invalid-file://-URL catch, AND the DEFAULT lazy node:fs
 *     warm-file reader (a REAL temp file read — no injected `read` seam).
 *   - demand/store.ts: FsEverStore's read/list NON-ENOENT rethrow (a real IO error is not swallowed).
 *   - tiers/promote.ts: prebakeCandidates() after a route crosses the prebake threshold.
 *   - tiers/synthesis/events.ts: NOOP_HEAL_EVENTS (the default no-op sink is callable + a no-op).
 *
 * Real temp files under the OS temp root (cleaned up); no model, no network, no creds.
 */

import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  makeShadowHandle,
  resolveWarmSource,
  fileUrlToPath,
  FsEverStore,
  PromotionEngine,
  RenderTier,
  NOOP_HEAL_EVENTS,
} from "../src/index.js";
import type {
  ShadowProxyFront,
  ShadowCutoverController,
  RuntimeHandle,
  HealEvent,
} from "../src/index.js";

// ── shadow/branch.ts — the three defensive catch arms ──────────────────────────

function proxyFront(cutover: Set<string>): ShadowProxyFront {
  return {
    origin: { url: "http://127.0.0.1:1", reachable: true, tenantId: "t1" },
    cutoverRoutes: () => cutover,
    async handle() {
      return new Response("origin", { status: 200 });
    },
  };
}

function controller(onCalled?: (r: string) => void): ShadowCutoverController {
  return {
    async onOriginUnavailable(route: string): Promise<Response> {
      onCalled?.(route);
      return new Response("last-good", { status: 200, headers: { "x-ever-served-by": "shadow-last-good" } });
    },
  };
}

describe("makeShadowHandle — the defensive R4 catch arms (014 §24.6)", () => {
  it("a cut-over route whose origin PROBE throws fails safe to the last-good render", async () => {
    const calls: string[] = [];
    const everHandle: RuntimeHandle = async () => new Response("ever", { status: 200 });
    const handle = makeShadowHandle(everHandle, {
      proxy: proxyFront(new Set(["/p"])),
      cutover: controller((r) => calls.push(r)),
      // an isOriginAvailable that THROWS → the catch treats origin as down (fail-safe, R4).
      isOriginAvailable: () => { throw new Error("probe blew up"); },
    });
    const res = await handle(new Request("https://x.test/p"));
    expect(res.headers.get("x-ever-served-by")).toContain("last-good");
    expect(calls).toContain("/p");
  });

  it("a cut-over route whose Ever Zero render THROWS degrades to the R4 last-good render (never a 5xx leak)", async () => {
    const everHandle: RuntimeHandle = async () => { throw new Error("ever render exploded"); };
    const handle = makeShadowHandle(everHandle, {
      proxy: proxyFront(new Set(["/p"])),
      cutover: controller(),
      isOriginAvailable: () => true, // origin is up, but the Ever Zero render itself throws
    });
    const res = await handle(new Request("https://x.test/p"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ever-served-by")).toContain("last-good");
  });

  it("defaultRouteKey falls back to the raw url when the URL cannot be parsed", async () => {
    // a Request-like with an unparseable url → defaultRouteKey's catch returns req.url verbatim.
    const badReq = { url: "::::not a url::::", method: "GET" } as unknown as Request;
    const everHandle: RuntimeHandle = async () => new Response("ever", { status: 200 });
    // no override routeKey → the default key function runs over the bad url.
    const handle = makeShadowHandle(everHandle, {
      proxy: proxyFront(new Set()), // empty cut-over set → not a cut-over route → proxied
      cutover: controller(),
    });
    // a non-cut-over route is proxied; the key derivation must not throw on the bad url.
    const res = await handle(badReq);
    expect(res.status).toBe(200);
  });
});

// ── traffic/write-back.ts — fileUrlToPath catch + DEFAULT node:fs reader ───────

describe("resolveWarmSource / fileUrlToPath — default fs reader + invalid-URL fallback", () => {
  it("reads a committed artifact through the DEFAULT lazy node:fs reader (no injected read seam)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ever-rt-warm-"));
    try {
      const file = join(dir, "latest.json");
      const artifact = {
        version: "1",
        generatedAt: "2026-06-16T00:00:00.000Z",
        routes: [{ route: "/", requestCount: 5, lastSeen: "2026-06-16T00:00:00.000Z", tierHits: {}, generationCostMs: 0 }],
      };
      writeFileSync(file, JSON.stringify(artifact), "utf8");
      // NO `read` dep → the default lazy node:fs/promises reader does a REAL file read (the point
      // under test: the lazy node:fs warm-file reader path executes against a real file).
      const { artifact: out } = await resolveWarmSource({ file }, { assertSource: () => {} });
      expect(out.routes.some((r) => r.route === "/")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves a real file:// URL through the default reader (the file:// → path decode)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ever-rt-warm2-"));
    try {
      const file = join(dir, "résumé #1 50% + %20.json");
      writeFileSync(file, JSON.stringify({ version: "1", routes: [] }), "utf8");
      const url = pathToFileURL(file).href;
      // the point under test is the file:// → path decode + default reader; assert it resolved to a
      // real artifact (the `routes` array is present), not the degradation classification.
      const { artifact } = await resolveWarmSource({ url }, { assertSource: () => {} });
      expect(Array.isArray(artifact.routes)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("decodes local file URLs once without decoding ordinary paths", () => {
    expect(fileUrlToPath("file:///C:/TEAM%7E1/a%20b%23c.json")).toBe("C:/TEAM~1/a b#c.json");
    expect(fileUrlToPath("file:///data/%2520+%C3%A9.json")).toBe("/data/%20+é.json");
    expect(fileUrlToPath("/data/%20.json")).toBe("/data/%20.json");
  });

  it.each(["%2F", "%5c", "%00"])("does not turn %s into a path boundary", async (escape) => {
    const read = vi.fn(async () => "");
    await expect(resolveWarmSource(
      { file: `file:///data/first${escape}second.json` },
      { assertSource: () => {}, read },
    )).rejects.toThrow(/invalid file URL/i);
    expect(read).not.toHaveBeenCalled();
  });

  it("fileUrlToPath falls back to a manual strip when the file:// URL is malformed (catch arm)", () => {
    // a malformed file:// URL that `new URL()` rejects → the catch slices the scheme off manually.
    const out = fileUrlToPath("file://%%%-not-a-valid-url");
    expect(out).toBe("%%%-not-a-valid-url");
    // a non-file source is returned unchanged (the early return).
    expect(fileUrlToPath("/plain/path")).toBe("/plain/path");
  });
});

// ── demand/store.ts — a non-ENOENT IO error is rethrown (not swallowed) ─────────

describe("FsEverStore — a real IO error (not file-not-found) propagates", () => {
  it("readManifest rethrows a non-ENOENT readFile error (the readJsonFile catch rethrow)", async () => {
    const ioErr = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    const store = new FsEverStore({
      everDir: "/ever",
      fs: {
        readFile: async () => { throw ioErr; },
        writeFile: async () => {},
        mkdir: async () => {},
      },
    });
    await expect(store.readManifest()).rejects.toThrow(/EACCES/);
  });

  it("listGaps rethrows a non-ENOENT readFile error", async () => {
    const ioErr = Object.assign(new Error("EIO: io error"), { code: "EIO" });
    const store = new FsEverStore({
      everDir: "/ever",
      fs: {
        readFile: async () => { throw ioErr; },
        writeFile: async () => {},
        mkdir: async () => {},
      },
    });
    await expect(store.listGaps()).rejects.toThrow(/EIO/);
  });
});

// ── tiers/promote.ts — prebakeCandidates after the threshold is crossed ────────

describe("PromotionEngine.prebakeCandidates", () => {
  it("lists a route once it crosses the prebake threshold (2→0)", () => {
    const engine = new PromotionEngine({ prebakeThreshold: 1 });
    expect(engine.prebakeCandidates()).toEqual([]);
    // observing a Tier-2 (TemplateFill) serve for a route at threshold 1 marks it a candidate.
    engine.observe(RenderTier.TemplateFill, "/jobs::fam", "/jobs");
    expect(engine.prebakeCandidates()).toContain("/jobs");
    expect(engine.isPrebakeCandidate("/jobs")).toBe(true);
  });
});

// ── tiers/synthesis/events.ts — NOOP_HEAL_EVENTS ───────────────────────────────

describe("NOOP_HEAL_EVENTS", () => {
  it("is a callable no-op default sink (never throws)", () => {
    const event = { kind: "attempt" } as unknown as HealEvent;
    expect(() => NOOP_HEAL_EVENTS(event)).not.toThrow();
    expect(NOOP_HEAL_EVENTS(event)).toBeUndefined();
  });
});
