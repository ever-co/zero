/**
 * @ever-zero/core · instructions/recognize.ts — recognize the present instruction files per role across
 * the located layout (041-agent-instructions; FR-005/FR-010/FR-011/FR-015).
 *
 * Consumes the already-landed 036 `ProjectLayout` view (the `ProjectLayoutRef` seam minted at
 * @ever-zero/core/src/tokens.ts; spec docs say "035" but 035 is `AgentRuntimeRef` — the layout resolver
 * shipped under 036 at ../onramp/layout/) as the TYPED dependency for *where* files live
 * (`ProjectLayout.locate('instructions')`), maps each located candidate path to its role via the
 * single recognized set (`roleForAlias`, FR-012), and ADMITS ONLY declarative Markdown — a
 * code-shaped candidate (e.g. `*.ts`) is NOT an instruction fact (Principle 1, FR-011). Each
 * recognized file is scoped to the directory it belongs to (root vs one sub-agent, D6/D7); a path
 * under an `agents/<name>/` (or `agent/subagents/<name>/`) dir scopes to that sub-agent, the rest to
 * root, and recognition for a given scope returns ONLY that scope's files (no cross-scope bleed).
 *
 * PURE / IO-free: the real fs read is supplied by an injected `readBody(path)` reader the kernel
 * wires at boot; the returned {@link InstructionFile.loadBody} closures are lazy and treat bodies as
 * DATA (never executed; Principle 5). NATIVE spec => GENERIC phrasing only.
 *
 * TODO(T032) [NEEDS CLARIFICATION — route to Governance] the `.ever/instructions.md` identity-section
 * split: whether the canonical sink should be sub-divided into an identity/rules/duties sub-structure
 * (so teaching can target a sub-section) versus remaining one flat writable sink, is OPEN. The interim
 * default here is ONE flat sink at role 'instructions' (slot 7), recognized whole; a structured-sink
 * recognizer is a later additive change. Linked to plan "Complexity & Risks" / spec "Clarifications".
 */

import type { ProjectLayout } from "../onramp/layout/index.js";
import { roleForAlias } from "./helpers.js";
import type { InstructionFile, InstructionScope } from "./contract.js";

/** Options for {@link recognizeInstructions}: the injected reader + which directory scope to bind. */
export interface RecognizeOptions {
  /** Maps a located repo-relative path → its lazy `loadBody()` closure (the kernel supplies fs). */
  readonly readBody: (path: string) => () => Promise<string>;
  /** Which scope to recognize for (root agent or one sub-agent). Default: 'root'. */
  readonly scope?: InstructionScope;
}

/** Only declarative Markdown is admitted as an instruction fact (FR-011, Principle 1). */
function isMarkdownPath(path: string): boolean {
  return /\.md$/i.test(path);
}

/** The sub-agent directory segments that scope a file to a named sub-agent (D6/D7). */
const SUBAGENT_DIR_RE = /(?:^|\/)(?:agents|agent\/subagents)\/([^/]+)\//;

/** Infer the scope of a located path: a sub-agent dir → that sub-agent, else root. */
function scopeOfPath(path: string): InstructionScope {
  const normalized = path.replace(/\\/g, "/");
  const m = SUBAGENT_DIR_RE.exec(normalized);
  return m ? { subAgent: m[1]! } : "root";
}

/** Do two scopes refer to the same directory scope? */
function sameScope(a: InstructionScope, b: InstructionScope): boolean {
  if (a === "root" || b === "root") return a === b;
  return a.subAgent === b.subAgent;
}

/**
 * Recognize the present instruction files for the requested scope. Reads the 036 layout's located
 * `instructions` candidate paths, keeps only recognized Markdown aliases, scopes each to its
 * directory, and returns ONLY the files whose scope matches `opts.scope` (default 'root'). Pure +
 * deterministic; the body is read lazily through the injected reader. Returns `[]` when nothing is
 * recognized (no error — the layer is always-on but never required, FR-015).
 */
export async function recognizeInstructions(
  layout: ProjectLayout,
  opts: RecognizeOptions,
): Promise<readonly InstructionFile[]> {
  const wantScope: InstructionScope = opts.scope ?? "root";
  const bindings = layout.locate("instructions");

  // Gather all candidate paths across every binding for the concept (dedup by path).
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const binding of bindings) {
    for (const p of binding.paths) {
      if (!seen.has(p)) {
        seen.add(p);
        candidates.push(p);
      }
    }
  }

  const files: InstructionFile[] = [];
  for (const path of candidates) {
    if (!isMarkdownPath(path)) continue; // code-shaped candidate dropped (FR-011)
    const role = roleForAlias(path);
    if (role === undefined) continue; // unrecognized alias
    const scope = scopeOfPath(path);
    if (!sameScope(scope, wantScope)) continue; // no cross-scope bleed (D6/D7)
    files.push(Object.freeze({ role, path, alias: path, scope, loadBody: opts.readBody(path) }));
  }

  return Object.freeze(files);
}
