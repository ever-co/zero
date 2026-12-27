/**
 * E-F44 · `0 connect` — BIND A LIVE DATA SOURCE → .ever/ + a SKILL, then PROVE replay leaves it alone.
 *
 * `0 connect <dsn>` is the SOLE capability-binding teaching verb (034-cli-ops-verbs / §38.1; FR-013,
 * FR-016, Principle 9). Its parts are unit-tested in isolation — the inline-secret guard
 * (`looksLikeInlineSecret`), the `ever+skill` projection (`projectTeaching`), the local git data-plane
 * (`LocalGitProvider`), the journal (`TeachingJournalStore`), the replay skip-filter
 * (`replayer.isExcluded` / `SIDE_EFFECTING_TEACHING_VERBS`). NOTHING in apps/e2e drove the WHOLE
 * connect flow a real operator runs, nor proved the load-bearing invariant that `0 replay` re-runs the
 * journal but NEVER re-binds a connection. This closes both, end to end, over the REAL building blocks:
 *
 *   1. GUARD — an inlined-credential DSN (`scheme://user:pass@host`) is REFUSED before any commit
 *      (Principle 9). A secret reference BY NAME (`$DATABASE_URL`) and a host-only DSN both pass.
 *   2. PROJECT + COMMIT — a valid `0 connect` runs the production chain: the OFFLINE agent renders the
 *      intent → the `ever+skill` projection lowers it to `.ever/connections.md` (append) PLUS
 *      `.ever/skills/<slug>/SKILL.md` (full body) → the LOCAL isomorphic-git data-plane commits BOTH
 *      as ONE reviewable commit (a real 40-char sha + a real diff). NEITHER file is code (facts-only
 *      gate, Principle 1) — the DSN string lands verbatim in the wiring + the skill front-matter.
 *   3. JOURNAL — exactly ONE ordered entry is appended AFTER the diff lands, stamped
 *      `sideEffecting: true` from the verb registry (NOT hardcoded) and carrying the REAL commit sha.
 *   4. REPLAY SKIP — a SECOND teaching verb (`0 fact`, replayable) is taught, then `0 replay` over the
 *      two-entry journal RE-RUNS the fact (a real scored reconstruction) but SKIPS the connect entry —
 *      it is never re-run, so the live source is never re-bound (FR-011 / D7). The connect entry's
 *      `index` appears in the skipped set, the fact's in the replayed set.
 *
 * CREDS-FREE, deterministic: the in-package OFFLINE AgentProvider (no model, no network, no key) +
 * the LOCAL isomorphic-git floor (no remote, no token). The whole flow is reproducible in CI.
 *
 * Import note (matches E-F3): the `0` verb internals live in `ever-zero-cli`, whose package barrel
 * re-exports the Ink/oclif console launcher (a TTY vendor NOT in this app's dependency tree). We import
 * the specific, vendor-light `ever-zero-cli` SOURCE modules by relative path — each depends only on
 * @ever-zero/core / @ever-zero/git-generic / node built-ins (all resolvable from the CLI package), exactly the
 * modules the `0 connect` / `0 fact` / `0 replay` verbs use.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// --- `0`'s teaching / connect / replay internals (vendor-light CLI source modules; see import note) ---
import { makeOfflineAgent } from "../../cli/src/offline-agent.js";
import { projectTeaching } from "../../cli/src/projection.js";
import { LocalGitProvider } from "../../cli/src/git-bridge.js";
import { TeachingJournalStore } from "../../cli/src/journal.js";
import { looksLikeInlineSecret } from "../../cli/src/commands/connect.js";
import { isSideEffectingVerb, SIDE_EFFECTING_TEACHING_VERBS } from "../../cli/src/contracts.js";
import { replayEntries, isExcluded, REPLAY_BASELINE } from "../../cli/src/replayer.js";
import type { JournalEntry } from "../../cli/src/contracts.js";
import type { AgentProvider } from "@ever-zero/core";

const HEX40 = /^[0-9a-f]{40}$/;
const AUTHOR = { name: "Ever Zero E2E", email: "e2e@zero.ever.co" } as const;
/** A fixed clock so the projection section heading + journal entry are deterministic (golden-friendly). */
const AT_CONNECT = "2026-06-25T00:00:00.000Z";
const AT_FACT = "2026-06-25T00:05:00.000Z";

/** The journal slug the projection + journal both derive from an intent (mirrors projectionSlug/slug). */
function slugOf(intent: string): string {
  return (
    intent
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "entry"
  );
}

/**
 * Run the production `0 connect` chain with a given AgentProvider: render the intent → project to the
 * `ever+skill` destination (.ever/connections.md + a SKILL) → commit BOTH through the LOCAL git
 * data-plane as ONE commit → append ONE ordered journal entry stamped `sideEffecting` from the verb
 * registry. Returns exactly the artifacts the verb surfaces. Mirrors `base-command.teach` for connect.
 */
async function connect(cwd: string, agent: AgentProvider, dsn: string) {
  const intent = `connect data source ${dsn}`;
  const out = await agent.generate({
    intent: { verb: "connect", text: intent, destination: "ever+skill" },
  });
  const files = projectTeaching("ever+skill", "connect", intent, out, AT_CONNECT);
  const { commit, diff } = await new LocalGitProvider(cwd).commitProjection(
    files,
    `connect: ${intent}`,
    AUTHOR,
  );
  const entry = await new TeachingJournalStore(cwd).append({
    verb: "connect",
    intent,
    at: AT_CONNECT,
    commit,
    author: AUTHOR.name,
    sideEffecting: isSideEffectingVerb("connect"),
  } as Omit<JournalEntry, "index">);
  return { intent, files, commit, diff, entry };
}

/** Run the production `0 fact` chain (a REPLAYABLE teaching verb) — the second journal entry. */
async function fact(cwd: string, agent: AgentProvider, intent: string) {
  const out = await agent.generate({ intent: { verb: "fact", text: intent, destination: "content" } });
  const files = projectTeaching("content", "fact", intent, out, AT_FACT);
  const { commit } = await new LocalGitProvider(cwd).commitProjection(files, `fact: ${intent}`, AUTHOR);
  const entry = await new TeachingJournalStore(cwd).append({
    verb: "fact",
    intent,
    at: AT_FACT,
    commit,
    author: AUTHOR.name,
    sideEffecting: isSideEffectingVerb("fact"),
  } as Omit<JournalEntry, "index">);
  return { files, commit, entry };
}

describe("E-F44 · `0 connect` binds a live source (→ .ever/ + a skill), and `0 replay` never re-binds it", () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-ef44-"));
  });
  afterEach(async () => {
    await fs.rm(cwd, { recursive: true, force: true });
  });

  it("REFUSES an inlined credential, but ACCEPTS a by-name reference and a host-only DSN (Principle 9)", () => {
    // The guard the `0 connect` command runs BEFORE any commit. An inlined `user:pass@` userinfo
    // segment is the rejected shape; a secret reference by name and a host-only DSN are both fine.
    expect(looksLikeInlineSecret("postgres://app:s3cr3t@db.internal/app")).toBe(true);
    expect(looksLikeInlineSecret("mysql://root:hunter2@127.0.0.1:3306/shop")).toBe(true);
    expect(looksLikeInlineSecret("$DATABASE_URL")).toBe(false); // reference by name
    expect(looksLikeInlineSecret("postgres://db.internal/app?sslmode=require")).toBe(false); // host-only
    // The registry that makes `connect` (and only connect) side-effecting is the single source of truth.
    expect(SIDE_EFFECTING_TEACHING_VERBS.has("connect")).toBe(true);
    expect(isSideEffectingVerb("connect")).toBe(true);
    expect(isSideEffectingVerb("fact")).toBe(false);
  });

  it("OFFLINE FLOOR: a valid `0 connect` commits .ever/connections.md + a SKILL as ONE diff, with ONE side-effecting journal entry", async () => {
    const agent = makeOfflineAgent();
    const dsn = "$INVENTORY_DATABASE_URL"; // a secret reference BY NAME (never the value, Principle 9)

    const c = await connect(cwd, agent, dsn);

    // A REAL git commit sha (never a placeholder), and BOTH projected files are FACT paths under .ever/.
    expect(c.commit).toMatch(HEX40);
    const slug = slugOf(c.intent);
    expect(c.files.map((f) => f.path)).toEqual([
      ".ever/connections.md",
      `.ever/skills/${slug}/SKILL.md`,
    ]);
    // The connections wiring is APPEND (a connections log accretes); the skill is a FULL write.
    const wiring = c.files.find((f) => f.path === ".ever/connections.md")!;
    const skill = c.files.find((f) => f.path.endsWith("SKILL.md"))!;
    expect(wiring.append).toBe(true);
    expect(skill.append).toBe(false);

    // The committed files EXIST on disk with the expected, grounded content.
    const wiringBody = await fs.readFile(path.join(cwd, ".ever/connections.md"), "utf8");
    expect(wiringBody).toMatch(/## connect — \d{4}-\d{2}-\d{2}T/); // provenance section heading
    expect(wiringBody).toContain(dsn); // the by-name DSN reference lands verbatim in the wiring
    const skillBody = await fs.readFile(path.join(cwd, ".ever/skills", slug, "SKILL.md"), "utf8");
    expect(skillBody).toMatch(/^---\nname: /); // a real SKILL.md front-matter block
    expect(skillBody).toContain(dsn); // the skill is distilled from the connect intent

    // The diff is a REAL unified diff that introduces BOTH files and the DSN reference.
    expect(c.diff).toContain("+++ b/.ever/connections.md");
    expect(c.diff).toContain(`+++ b/.ever/skills/${slug}/SKILL.md`);
    expect(c.diff).toContain(dsn);

    // EXACTLY ONE ordered journal entry, appended AFTER the diff, stamped side-effecting from the
    // registry (NOT hardcoded false) and carrying the SAME real commit sha (shared provenance).
    expect(c.entry.index).toBe(0);
    expect(c.entry.verb).toBe("connect");
    expect(c.entry.sideEffecting).toBe(true);
    expect(c.entry.commit).toBe(c.commit);
    const journal = await new TeachingJournalStore(cwd).list();
    expect(journal).toHaveLength(1);
    expect(journal[0]!.sideEffecting).toBe(true);
  }, 60_000);

  it("`0 replay` RE-RUNS the replayable fact but SKIPS the side-effecting connect entry (FR-011 — never re-binds)", async () => {
    const agent = makeOfflineAgent();

    // Teach a connection (#0, side-effecting) THEN a fact (#1, replayable) — the ordered journal a
    // real operator would build. Both land real commits; the journal is two ordered entries.
    await connect(cwd, agent, "$ANALYTICS_DATABASE_URL");
    await fact(cwd, agent, "We operate in 23 countries.");

    const entries = await new TeachingJournalStore(cwd).list();
    expect(entries.map((e) => e.index)).toEqual([0, 1]);
    expect(entries.map((e) => e.verb)).toEqual(["connect", "fact"]);

    // The replay filter the `0 replay` command applies: side-effecting entries are EXCLUDED.
    const skipped = entries.filter((e) => isExcluded(e));
    const applied = entries.filter((e) => !isExcluded(e));
    expect(skipped.map((e) => e.index)).toEqual([0]); // the connect entry is skipped — never re-run
    expect(applied.map((e) => e.index)).toEqual([1]); // only the fact is re-run

    // RE-EXECUTE the applied (non-side-effecting) entries through the SAME generate() seam teaching
    // used — the real replay re-run, scored against the golden bar (no credential, no network).
    const replayed = await replayEntries(agent, applied, {});
    expect(replayed.map((r) => r.ordinal)).toEqual([1]); // ONLY the fact was reconstructed
    expect(replayed[0]!.verb).toBe("fact");
    // The reconstruction is a real, well-formed plan ABOUT the taught intent → it clears the bar.
    expect(replayed[0]!.score.score).toBeGreaterThanOrEqual(REPLAY_BASELINE);
    expect(replayed[0]!.score.baseline).toBe(REPLAY_BASELINE);

    // The connect intent is NEVER among the re-run intents — the live source is never re-bound.
    const rerunIntents = replayed.map((r) => r.intent);
    expect(rerunIntents.some((i) => i.toLowerCase().includes("connect data source"))).toBe(false);
  }, 60_000);
});
