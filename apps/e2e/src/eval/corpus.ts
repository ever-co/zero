/**
 * @ever-zero/eval (co-located in apps/e2e) — the render-eval CORPUS loader (FR-001, NFR-001).
 *
 * A render-eval corpus is DECLARATIVE data (Principle 1): `.json`/`.yml` case files under
 * `.ever/evals/render/` (the default) in the data repo under test. Each case pins a `(route, intent,
 * data, kit, seed)` projection and the claims the agent renders for that route — the grounded facts it
 * cites PLUS, optionally, an ungrounded one the faithfulness gate must strip. The harness (harness.ts)
 * runs each case through the REAL runtime projection and scores it.
 *
 * The schema is Zod-via-Standard-Schema (render-eval.contract.ts) so the validator stays swappable; a
 * malformed case is rejected at load so a bad corpus never silently passes.
 */

import { promises as fs } from "node:fs";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

/** The default corpus root, relative to the data repo (cwd). A sibling of the golden floor. */
export const RENDER_EVALS_DIR = path.join(".ever", "evals", "render");

/** One projected content claim the agent renders for a route. */
export const RenderEvalClaim = z.object({
  /** the claim text the agent surfaces (lands in the projected HTML when grounded). */
  text: z.string().min(1),
  /**
   * the data-repo URI this claim cites. When it matches a source the grounding snapshot returned for
   * the route, the faithfulness gate KEEPS it; when it does not, the gate STRIPS it (omit-or-defer,
   * FR-010) — exactly the split the per-route faithfulness score measures.
   */
  cites: z.string().min(1),
});
export type RenderEvalClaim = z.infer<typeof RenderEvalClaim>;

/** One render-eval case: a pinnable projection + the claims to render + the grounding query. */
export const RenderEvalCase = z.object({
  /** stable case id (defaults to the file stem when omitted). */
  id: z.string().min(1),
  /** the route the case renders, e.g. "/jobs/backend-engineer". Drives the runtime request URL. */
  route: z.string().startsWith("/"),
  /**
   * the grounding query the route resolves to (defaults to `route`). The harness grounds the REAL data
   * repo with this and the gate keeps only claims whose `cites` is in the returned snapshot.
   */
  query: z.string().min(1).optional(),
  /** a short heading the projected page carries (the page title). */
  heading: z.string().min(1),
  /** the claims the agent renders for the route (each grounded-or-not by its `cites`). */
  claims: z.array(RenderEvalClaim).min(1),
  /** the pinnable seed (variance control; surfaces in the golden key — R8). Default "0". */
  seed: z.string().default("0"),
  /** the kit ref, for provenance/logging. Default the kit-html default catalog. */
  kit: z.object({ name: z.string(), version: z.string() }).default({
    name: "ever.kit-html.default",
    version: "1.0.0",
  }),
});
export type RenderEvalCase = z.infer<typeof RenderEvalCase>;

/**
 * Load + validate every render-eval case under `<cwd>/.ever/evals/render/` (or `dir`). Tolerates a
 * missing dir (→ an empty corpus, a vacuous pass). JSON is read by the YAML parser (one parser,
 * Appendix L.1). A case that fails the schema throws with the file name so a bad corpus fails loudly.
 *
 * @param cwd the data repo root the corpus lives in
 * @param dir override the corpus subdir (default {@link RENDER_EVALS_DIR})
 */
export async function loadRenderEvalCorpus(
  cwd: string,
  dir: string = RENDER_EVALS_DIR,
): Promise<RenderEvalCase[]> {
  const root = path.join(cwd, dir);
  let names: string[];
  try {
    names = await fs.readdir(root);
  } catch {
    return []; // no corpus dir → an empty corpus (a vacuous pass).
  }
  const files = names.filter((n) => /\.(json|ya?ml)$/i.test(n)).sort();
  const cases: RenderEvalCase[] = [];
  for (const file of files) {
    const raw = await fs.readFile(path.join(root, file), "utf8");
    const parsed = parseYaml(raw) as unknown;
    const withId =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? { id: file.replace(/\.[^.]+$/, ""), ...(parsed as Record<string, unknown>) }
        : parsed;
    const result = RenderEvalCase.safeParse(withId);
    if (!result.success) {
      throw new Error(`render-eval: invalid case in ${file}: ${result.error.issues[0]?.message ?? "schema error"}`);
    }
    cases.push(result.data);
  }
  return cases;
}
