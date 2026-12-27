/**
 * memory-ops — the named memory primitive backing `0 init` / `0 memory` / `0 validate` (T045, T046).
 *
 * Implements the `MemoryOps` contract:
 *   - `init()`    scaffolds `.ever/instructions.md` + the journal IN PLACE (distinct from create-ever-zero).
 *   - `memory()`  edits the durable guidance file directly — the explicit escape hatch (Principle 2).
 *   - `validate()` checks the data repo vs schemas + flags stale/contradictory facts, READ-ONLY.
 *
 * The default path is *teach, the model edits* (NFR-008); `0 memory <edit>` is the named escape hatch.
 * `0 validate` MUST NOT mutate the repo (`mutated: false`, FR-026, Principle 5).
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import { TeachingJournalStore } from "./journal.js";
import { validateEverYml, validateJournalEntry } from "./ever-yml-schema.js";
import type { JournalEntry } from "./contracts.js";
import type { MemoryOps } from "./console/contracts-v2.js";

const INSTRUCTIONS_REL = path.join(".ever", "instructions.md");
const JOURNAL_REL = path.join(".ever", "journal");

const INSTRUCTIONS_SEED =
  "# Instructions\n\nDurable guidance taught via `0 prefer/always/never/tone` — or edited directly " +
  "with `0 memory <edit>` (the explicit escape hatch).\n";

/** The `MemoryOps` implementation over a data repo on disk. */
export class RepoMemoryOps implements MemoryOps {
  constructor(private readonly cwd: string) {}

  /**
   * `0 init` — scaffold `.ever/instructions.md` + the journal IN PLACE (FR-024, §24.7). Idempotent:
   * does not clobber an existing instructions file. Distinct from `create-ever-zero`'s new-repo scaffold.
   */
  async init(): Promise<{ instructions: ".ever/instructions.md"; journal: ".ever/journal/" }> {
    await fs.mkdir(path.join(this.cwd, JOURNAL_REL), { recursive: true });
    const instructions = path.join(this.cwd, INSTRUCTIONS_REL);
    try {
      await fs.access(instructions);
    } catch {
      await fs.writeFile(instructions, INSTRUCTIONS_SEED, "utf8");
    }
    return { instructions: ".ever/instructions.md", journal: ".ever/journal/" };
  }

  /**
   * `0 memory <edit>` — append the edit to the durable guidance file directly (FR-025, NFR-008). The
   * escape hatch: a direct DATA edit to `.ever/instructions.md` (never code, Principle 1).
   */
  async memory(edit: string): Promise<void> {
    const instructions = path.join(this.cwd, INSTRUCTIONS_REL);
    let current = "";
    try {
      current = await fs.readFile(instructions, "utf8");
    } catch {
      current = INSTRUCTIONS_SEED;
    }
    const next = current.endsWith("\n") ? `${current}\n${edit}\n` : `${current}\n\n${edit}\n`;
    await fs.writeFile(instructions, next, "utf8");
  }

  /**
   * `0 validate` — READ-ONLY check of the data repo vs schemas; flags stale/contradictory facts. It
   * MUST NOT mutate the repo (`mutated: false`, FR-026, Principle 5).
   *
   * REAL schema validation (creds-free, via `ajv`):
   *   - ever.yml MUST parse AND satisfy its JSON-Schema (a non-array `plugins:`, a non-string env
   *     reference, an unknown `link:` key, etc. are schema errors — the contract rejects bad input);
   *   - each journal entry file MUST parse AND satisfy the journal-entry schema (a missing
   *     `index`/`verb`/`at`, a malformed JSON file, etc. are schema errors);
   *   - the journal MUST be strictly ordered (a gap/duplicate index is a stale/contradictory fact).
   *
   * REAL contradiction detection (creds-free, pure logic — {@link detectContradictions}) layered on
   * the schema FLOOR: it cross-checks the CONTENT of the well-formed data for facts that conflict
   * with the schema's intent or with each other — a duplicate journal index, a `forget`/`correct` of
   * an intent never taught, an env NAME bound to two DIFFERENT references, a `link.target` naming a
   * deploy plugin not installed. The richer grounding validation (content records vs their content
   * schemas via a GroundingProvider) stays the credentialed half (TODO(infra)); these pure
   * cross-fact contradictions need no credential and run here.
   */
  async validate(): Promise<{
    schemaErrors: readonly string[];
    staleFacts: readonly string[];
    contradictions: readonly string[];
    readonly mutated: false;
  }> {
    const schemaErrors: string[] = [];
    const staleFacts: string[] = [];

    // ever.yml must exist, parse, AND satisfy its schema. We read + parse the RAW file here (rather
    // than the tolerant readEverYml, which swallows a parse error) so malformed YAML is a real error.
    const everYmlPath = path.join(this.cwd, "ever.yml");
    let raw: string | null = null;
    try {
      raw = await fs.readFile(everYmlPath, "utf8");
    } catch {
      schemaErrors.push("ever.yml is missing");
    }
    // The well-formed parsed doc, when it satisfied the schema — fed to the content contradiction pass.
    let validDoc: Record<string, unknown> | null = null;
    if (raw !== null) {
      let parsed: unknown;
      try {
        parsed = parseYaml(raw);
      } catch {
        parsed = undefined;
        schemaErrors.push("ever.yml is not valid YAML");
      }
      if (parsed !== undefined) {
        // A scalar/array top-level is not a config object; otherwise validate against the schema.
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          schemaErrors.push("ever.yml must be a mapping (object)");
        } else {
          const errs = validateEverYml(parsed);
          schemaErrors.push(...errs);
          if (errs.length === 0) validDoc = parsed as Record<string, unknown>;
        }
      }
    }

    // Validate every journal entry file against the journal-entry schema, reading the RAW files (the
    // store's list() silently skips unreadable entries, which would hide a malformed entry). Then
    // check strict ordering over the well-formed entries.
    const journalDir = new TeachingJournalStore(this.cwd).dir;
    let files: string[] = [];
    try {
      files = (await fs.readdir(journalDir)).filter((f) => f.endsWith(".json")).sort();
    } catch {
      files = []; // no journal dir yet → nothing to validate (a fresh repo).
    }
    const ordered: number[] = [];
    // The well-formed entries (schema-valid) feed the content contradiction pass below.
    const validEntries: JournalEntry[] = [];
    for (const file of files) {
      let entry: unknown;
      try {
        entry = JSON.parse(await fs.readFile(path.join(journalDir, file), "utf8"));
      } catch {
        schemaErrors.push(`journal entry ${file} is not valid JSON`);
        continue;
      }
      const idx = ordered.length;
      const errs = validateJournalEntry(entry, idx);
      schemaErrors.push(...errs);
      if (errs.length === 0) {
        ordered.push((entry as { index: number }).index);
        validEntries.push(entry as JournalEntry);
      }
    }
    ordered.forEach((index, i) => {
      if (index !== i) staleFacts.push(`journal entry ${i} has out-of-order index ${index}`);
    });

    // Content-vs-schema contradiction detection over the WELL-FORMED data only (pure, creds-free).
    const contradictions = detectContradictions(validDoc, validEntries);

    return { schemaErrors, staleFacts, contradictions, mutated: false };
  }
}

/** The teaching verbs that RETRACT or AMEND a prior fact — they presuppose a matching earlier `fact`. */
const RETRACTING_VERBS = new Set(["forget", "correct"]);

/**
 * Detect content-vs-schema CONTRADICTIONS across the well-formed data (pure, deterministic,
 * creds-free). The schema floor already proved each fact is individually well-shaped; this pass finds
 * facts that conflict with the schema's INTENT or with EACH OTHER:
 *
 *   1. a DUPLICATE journal index — two entries claim the same ordinal (the append-only ordering
 *      invariant says ordinals are unique; a duplicate is a contradiction, not just out-of-order);
 *   2. a `forget`/`correct` whose target intent was NEVER `fact`-recorded earlier — you cannot retract
 *      or amend a fact that was never taught (a contradiction between the retraction and the record);
 *   3. an env NAME bound to TWO DIFFERENT references — the same name maps to different `@refs` across
 *      the top-level `env:` and an `environments.<env>.env` scope (which reference wins is ambiguous);
 *   4. a `link.target` naming a deploy plugin that is NOT in `plugins:` — the binding references a
 *      target that was never installed (content vs the declared plugin set).
 *
 * Each contradiction is a human-readable string. An empty array means the content is internally
 * consistent. This is the creds-free half of grounding validation (the GroundingProvider's
 * content-record checks stay credentialed).
 */
export function detectContradictions(
  doc: Record<string, unknown> | null,
  entries: readonly JournalEntry[],
): string[] {
  const contradictions: string[] = [];

  // (1) duplicate journal index — the append-only invariant requires unique ordinals.
  const seenIndex = new Set<number>();
  for (const e of entries) {
    if (seenIndex.has(e.index)) {
      contradictions.push(`journal has a duplicate index ${e.index} (ordinals must be unique)`);
    }
    seenIndex.add(e.index);
  }

  // (2) a retraction/amendment of an intent that was never `fact`-recorded earlier. We walk in
  // ordinal order and track the set of intents introduced by a prior `fact`; a `forget`/`correct`
  // of an intent absent from that set contradicts the record.
  const taughtIntents = new Set<string>();
  const ordered = [...entries].sort((a, b) => a.index - b.index);
  for (const e of ordered) {
    if (e.verb === "fact") {
      taughtIntents.add(e.intent);
    } else if (RETRACTING_VERBS.has(e.verb)) {
      if (!taughtIntents.has(e.intent)) {
        contradictions.push(
          `journal entry ${e.index} (${e.verb} "${e.intent}") retracts/amends an intent that was never taught (no prior fact)`,
        );
      }
    }
  }

  if (doc !== null) {
    // (3) the same env NAME bound to two DIFFERENT references across the top-level + an env scope.
    const topEnv = isStringRecord(doc["env"]) ? (doc["env"] as Record<string, string>) : {};
    const environments = isPlainObject(doc["environments"])
      ? (doc["environments"] as Record<string, unknown>)
      : {};
    for (const [scopeName, scope] of Object.entries(environments)) {
      if (scopeName === "branches") continue; // branch overrides are intentional re-points, not conflicts.
      const scopeEnv =
        isPlainObject(scope) && isStringRecord((scope as Record<string, unknown>)["env"])
          ? ((scope as Record<string, unknown>)["env"] as Record<string, string>)
          : {};
      for (const [name, ref] of Object.entries(scopeEnv)) {
        const top = topEnv[name];
        if (top !== undefined && top !== ref) {
          contradictions.push(
            `env "${name}" is bound to two different references: "${top}" (top-level) vs "${ref}" (${scopeName})`,
          );
        }
      }
    }

    // (4) a link.target naming a deploy plugin not present in plugins:.
    const link = isPlainObject(doc["link"]) ? (doc["link"] as Record<string, unknown>) : null;
    const target = link && typeof link["target"] === "string" ? (link["target"] as string) : null;
    const plugins = Array.isArray(doc["plugins"]) ? (doc["plugins"] as unknown[]) : [];
    const pluginNames = plugins.filter((p): p is string => typeof p === "string");
    if (target !== null && pluginNames.length > 0 && !pluginNames.includes(target)) {
      contradictions.push(
        `link.target "${target}" names a deploy plugin not present in plugins: [${pluginNames.join(", ")}]`,
      );
    }
  }

  return contradictions;
}

/** Whether a value is a plain (non-null, non-array) object. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Whether a value is a flat record of string→string (the env-reference shape). */
function isStringRecord(value: unknown): value is Record<string, string> {
  return isPlainObject(value) && Object.values(value).every((v) => typeof v === "string");
}
