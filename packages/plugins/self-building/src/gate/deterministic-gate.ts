/**
 * @ever-zero/plugin-self-building — the DETERMINISTIC a11y + policy hard gate (R4; FR-005, NFR-009).
 *
 * spec-028 §9.1 / synthesis-gate.policy.md §2 require schema + policy + a11y to be a DETERMINISTIC,
 * BINARY hard gate — "never a score" — enforceable by the harness without a model. Today the only place
 * a11y/policy are scored is the LLM judge (`synthesis/judge.ts` `scoreProposal`, which asks the model
 * for `"a11y": "pass"|"fail"`). That conflicts with FR-005 (deterministic) and FR-006 (the LLM judge is
 * ADVISORY only, render-eval.contract.ts `GATE_BEATS_JUDGE`).
 *
 * This module is the deterministic half: a STRUCTURAL, creds-free rule set over the proposal's rendered
 * inert HTML (P6). It is the SAME rule family the render-eval harness ships (`apps/e2e/src/eval/
 * a11y-policy.ts`) — kept here too so the self-building gate can consume a binary verdict WITHOUT
 * reaching into the e2e app (dependency direction). axe-core is the named a11y reference but is a heavy
 * browser dep; per NFR-012 it sits behind the {@link A11yChecker} seam — the deterministic default rule
 * set (img-alt / label-for / heading-order / lang / landmark) ships so the gate runs everywhere.
 *
 * Wired into `gate.ts` as an OPTIONAL seam: when injected, the deterministic verdict is the BINDING
 * a11y/policy decision and the model judge's a11y/policy become advisory (R5). Absent ⇒ the prior
 * behaviour (the judge gates), so this is purely additive.
 */

/** A binary check result — pass/fail + the human-readable violations (never a score, FR-005). */
export interface DeterministicCheck {
  readonly pass: boolean;
  readonly violations: readonly string[];
}

/** A pluggable a11y checker over the rendered HTML (NFR-012 seam; default below, axe-core injects). */
export interface A11yChecker {
  check(html: string): DeterministicCheck;
}

/** The deterministic a11y + policy verdict for a rendered proposal (both binary). */
export interface DeterministicGateVerdict {
  readonly a11y: DeterministicCheck;
  readonly policy: DeterministicCheck;
}

/**
 * The seam `gate.ts` consumes (R4). Given a proposal + its immutable preview URL, return the
 * DETERMINISTIC a11y + policy verdict over what was rendered. The caller owns the rendered HTML (it
 * owns the `PreviewRenderer`), so the default adapter is built from a `previewHtml(url)` resolver via
 * {@link makeDeterministicGate}. Kept an interface so a heavier (axe-core/headless) gate can drop in.
 */
export interface DeterministicGate {
  evaluate(proposal: { url: string }, previewUrl: string): Promise<DeterministicGateVerdict>;
}

/** Strip HTML comments so a rule never matches a commented-out fragment. */
function withoutComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

/** Every `<tag …>` opening for `tag` (case-insensitive), with its raw attribute text. */
function openingTags(html: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(\\s[^>]*?)?>`, "gi");
  return [...html.matchAll(re)].map((m) => m[0]);
}

/** Does an opening-tag string carry a non-empty `attr="…"` / `attr='…'`? */
function hasNonEmptyAttr(openTag: string, attr: string): boolean {
  const re = new RegExp(`\\s${attr}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i");
  const m = re.exec(openTag);
  if (!m) return false;
  return ((m[2] ?? m[3] ?? "").trim()).length > 0;
}

/**
 * The DEFAULT deterministic a11y rule set (creds-free, no dependency). Conservative — fails only on
 * STRUCTURAL omissions a kit can always satisfy: img-alt, label-for, heading-order, lang (full docs),
 * landmark presence (full docs). A clean kit-html projection passes; a hand-broken page fails.
 */
export const defaultA11yChecker: A11yChecker = {
  check(rawHtml: string): DeterministicCheck {
    const html = withoutComments(rawHtml);
    const violations: string[] = [];

    for (const img of openingTags(html, "img")) {
      if (!hasNonEmptyAttr(img, "alt")) {
        violations.push(`img-alt: <img> missing a non-empty alt — ${img.slice(0, 80)}`);
      }
    }

    const labelFors = new Set(
      [...html.matchAll(/<label\b[^>]*\sfor\s*=\s*("([^"]*)"|'([^']*)')/gi)].map(
        (m) => (m[2] ?? m[3] ?? "").trim(),
      ),
    );
    for (const tag of ["input", "select", "textarea"]) {
      for (const ctrl of openingTags(html, tag)) {
        if (tag === "input" && /\stype\s*=\s*("|')?(hidden|submit|button|image|reset)/i.test(ctrl)) continue;
        const idMatch = /\sid\s*=\s*("([^"]*)"|'([^']*)')/i.exec(ctrl);
        const id = (idMatch?.[2] ?? idMatch?.[3] ?? "").trim();
        const labelled =
          (id.length > 0 && labelFors.has(id)) ||
          hasNonEmptyAttr(ctrl, "aria-label") ||
          hasNonEmptyAttr(ctrl, "aria-labelledby");
        if (!labelled) {
          violations.push(`label-for: <${tag}> has no associated label — ${ctrl.slice(0, 80)}`);
        }
      }
    }

    const headings = [...html.matchAll(/<h([1-6])\b/gi)].map((m) => Number(m[1]));
    let prev = 0;
    for (const level of headings) {
      if (prev !== 0 && level > prev + 1) {
        violations.push(`heading-order: heading jumped from h${prev} to h${level} (skipped a level)`);
      }
      prev = level;
    }

    const htmlTag = openingTags(html, "html")[0];
    if (htmlTag && !hasNonEmptyAttr(htmlTag, "lang")) {
      violations.push("lang: <html> is missing a non-empty lang attribute");
    }
    if (htmlTag) {
      const hasLandmark =
        /<(main|nav|header|footer|aside|section)\b/i.test(html) || /\srole\s*=\s*("|')?\w/i.test(html);
      if (!hasLandmark) violations.push("landmark: full document exposes no landmark region");
    }

    return { pass: violations.length === 0, violations };
  },
};

/** The DETERMINISTIC policy gate (P6 inert-HTML invariants) — no script/iframe/inline-handler/js-url. */
export function checkPolicy(rawHtml: string): DeterministicCheck {
  const html = withoutComments(rawHtml);
  const violations: string[] = [];
  if (/<script\b/i.test(html)) violations.push("policy: inert HTML must not contain a <script> tag");
  if (/<iframe\b/i.test(html)) violations.push("policy: inert HTML must not embed an <iframe>");
  if (/<object\b/i.test(html)) violations.push("policy: inert HTML must not embed an <object>");
  if (/<embed\b/i.test(html)) violations.push("policy: inert HTML must not embed an <embed>");
  const onHandler = /<[^>]*\son[a-z]+\s*=\s*("|'|[^\s>])/i.exec(html);
  if (onHandler) violations.push(`policy: inline event handler is forbidden — ${onHandler[0].slice(0, 80)}`);
  if (/\b(href|src|action)\s*=\s*("|')?\s*javascript:/i.test(html)) {
    violations.push("policy: javascript: URL is forbidden in href/src/action");
  }
  return { pass: violations.length === 0, violations };
}

/** Run the deterministic a11y + policy checks over a rendered HTML string. Pure; binary verdicts. */
export function deterministicGateOverHtml(
  html: string,
  a11y: A11yChecker = defaultA11yChecker,
): DeterministicGateVerdict {
  return { a11y: a11y.check(html), policy: checkPolicy(html) };
}

/**
 * Build the {@link DeterministicGate} seam from a `previewHtml(url)` resolver the caller supplies (it
 * owns the rendered HTML behind the preview URL). The gate fetches the HTML for the preview and runs the
 * deterministic checks. A resolver that throws / returns no HTML yields a FAIL-CLOSED verdict (an
 * unreadable preview cannot be certified accessible) so the gate never admits an unverifiable page.
 *
 * @param previewHtml resolve the rendered inert HTML for a preview URL (e.g. read the immutable preview)
 * @param a11y        the a11y checker (default {@link defaultA11yChecker}; axe-core injects here)
 */
export function makeDeterministicGate(
  previewHtml: (previewUrl: string) => Promise<string> | string,
  a11y: A11yChecker = defaultA11yChecker,
): DeterministicGate {
  return {
    async evaluate(_proposal, previewUrl) {
      let html: string;
      try {
        html = await previewHtml(previewUrl);
      } catch {
        html = "";
      }
      if (typeof html !== "string" || html.length === 0) {
        // Fail-closed: an unreadable preview is treated as both a11y and policy failures.
        const fail: DeterministicCheck = {
          pass: false,
          violations: ["deterministic-gate: preview HTML was unreadable (fail-closed)"],
        };
        return { a11y: fail, policy: fail };
      }
      return deterministicGateOverHtml(html, a11y);
    },
  };
}
