/**
 * T018 / T046 (038-channels) — the load-bearing no-product-named guard over the WHOLE channel surface.
 * @ever-zero/runtime · packages/runtime/test/no-product-named.test.ts
 *
 * A permanent guardrail (promoted from T018 to the T046 build-failing guard): the native channel seam
 * is GENERIC (band 035-042). NO messaging product and NO guest runtime may be named in any export,
 * type, or doc-string across the @ever-zero/core + @ever-zero/plugin + @ever-zero/runtime channel surface — the three
 * kinds are TRANSPORT SHAPES only ("http" | "chat-webhook" | "scheduled"). Per-product channels and
 * guest-runtime bridges live ONLY in their own opt-in plugin packages (FR-013/FR-014, NFR-002;
 * Principle 8). This guard scans the actual source files (code + JSDoc) and FAILS the
 * build if a forbidden name appears.
 *
 * Creds-free / offline-deterministic: every assertion is a file read + a regex over the bytes.
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Messaging products + guest runtimes + inbound web frameworks that MUST NOT appear in the seam.
 * Each entry is a word-bounded pattern so it never trips on ordinary English (e.g. "pipeline",
 * "inline", "discipline" must NOT match a messaging product). The load-bearing names are the
 * concrete products/runtimes/frameworks the native band 035-042 forbids (CON-001, Principle 8).
 */
const FORBIDDEN = [
  // messaging products
  "slack",
  "discord",
  "telegram",
  "whatsapp",
  "messenger",
  "twilio",
  "microsoft teams",
  "\\bteams\\b",
  "google chat",
  "mattermost",
  "rocket\\.chat",
  "wechat",
  "intercom",
  // guest runtimes / agent frameworks named as products
  "\\beve\\b",
  "gitagent",
  "\\bflue\\b",
  "langgraph",
  "mastra",
  "llamaindex",
  // inbound web frameworks (kinds are structural over `req: unknown`)
  "\\bh3\\b",
  "\\bnitro\\b",
  "\\bexpress\\b",
  "\\bfastify\\b",
  "next\\.js",
];
const FORBIDDEN_RE = new RegExp(`(${FORBIDDEN.join("|")})`, "i");

/** Recursively collect every .ts source file under a channels directory. */
function collectTs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = `${dir}/${entry}`;
    if (statSync(full).isDirectory()) out.push(...collectTs(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

const SURFACES = [
  fileURLToPath(new URL("../src/channels/", import.meta.url)), // @ever-zero/runtime
  fileURLToPath(new URL("../../core/src/channels/", import.meta.url)), // @ever-zero/core
];

describe("038 channels — no-product-named guard (T018/T046, CON-001/Principle 8)", () => {
  it("scans the @ever-zero/core + @ever-zero/runtime channel surface (and finds source files)", () => {
    const files = SURFACES.flatMap(collectTs);
    expect(files.length).toBeGreaterThan(0);
  });

  it("no messaging product / guest runtime / web framework name appears in the channel surface", () => {
    const files = SURFACES.flatMap(collectTs);
    const offenders: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      const lines = src.split(/\r?\n/);
      lines.forEach((line, i) => {
        if (FORBIDDEN_RE.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders, `forbidden product/runtime name in channel surface:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("the @ever-zero/core channel tokens module names no product (the provider id is generic)", () => {
    const tokens = readFileSync(fileURLToPath(new URL("../../core/src/tokens.ts", import.meta.url)), "utf8");
    // Only inspect the channel-provider token line(s) — the generic seam id.
    const channelLines = tokens.split(/\r?\n/).filter((l) => /channel/i.test(l));
    for (const line of channelLines) {
      expect(FORBIDDEN_RE.test(line), `forbidden name on a channel token line: ${line}`).toBe(false);
    }
  });

  // T046 (promotion): the guard is the permanent, build-failing rule over the WHOLE seam surface —
  // @ever-zero/core + @ever-zero/plugin + @ever-zero/runtime (tasks.md T046). @ever-zero/plugin has no dedicated
  // `channels/` tree (the channel point + token mirror live in the shared points.ts / tokens.ts /
  // capabilities.ts), so scan the channel-relevant LINES of those files.
  it("the @ever-zero/plugin channel surface (point + token mirror + capability) names no product", () => {
    const PLUGIN_FILES = [
      fileURLToPath(new URL("../../plugin/src/points.ts", import.meta.url)),
      fileURLToPath(new URL("../../plugin/src/tokens.ts", import.meta.url)),
      fileURLToPath(new URL("../../plugin/src/capabilities.ts", import.meta.url)),
    ];
    const offenders: string[] = [];
    for (const file of PLUGIN_FILES) {
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, i) => {
        // Only the channel-relevant lines are part of THIS seam surface; other lines belong to
        // sibling seams (035/036/037) and are out of scope of the 038 channel guard.
        if (/channel/i.test(line) && FORBIDDEN_RE.test(line)) {
          offenders.push(`${file}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders, `forbidden product/runtime name on a @ever-zero/plugin channel line:\n${offenders.join("\n")}`).toEqual([]);
  });
});
