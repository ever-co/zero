/**
 * E-F-LIVE-FAITHFULNESS · a NEW gated REAL-MODEL e2e: generate a tiny site from a data folder through
 * the LIVE OpenRouter model and prove the two faithfulness properties that the existing flagship
 * Scenario 3 does NOT explicitly assert:
 *
 *   (A) GROUNDING — a UNIQUE, recognizable fact the operator authored in `content/` survives the real
 *       model into the served HTML (the model is genuinely grounded on the supplied facts, not riffing
 *       from its own training).
 *   (B) ANTI-FABRICATION — easily-invented facts that are DELIBERATELY ABSENT from the data (a phone
 *       number, a street address, a dollar price, an email) do NOT appear in the rendered page. This is
 *       the anti-hallucination guardrail the Constitution's grounding contract requires: "never invent
 *       products, prices, or hours" — here proven against a real, non-deterministic model.
 *
 * This complements the flagship Scenario 3 (which checks RELEVANT keywords appear) by adding the
 * NEGATIVE half — that the model did not fabricate concrete, checkable claims outside the grounding.
 * It drives the EXACT same shipped seam the `0` CLI uses: the deterministic `planRoutes` content scan +
 * the opt-in `@ever-zero/provider-ai-openrouter` AgentProvider against the live key + the CLI's own
 * `planNodeToHtml`/`htmlDocument` render lowering. No app code is written (data, never code); no real
 * deployment is created (purely local generate + in-memory render).
 *
 * GATED: `it.skipIf(!hasCred("OPENROUTER_API_KEY"))` — SKIPS cleanly on a creds-free checkout so the
 * suite stays green, runs for REAL when the key is present (auto-loaded from the local credentials folder). The key
 * value is never read or logged here; only its presence is gated on. A genuine provider/protocol defect
 * FAILS the test loudly; only a transient free-tier outage (rate limit / 5xx / network) SKIPS.
 *
 * COST DISCIPLINE: one tiny single-page site, a cheap broadly-available model, a short instruction.
 * Style: matches the e-fNN family (vitest + node built-ins; HTML assertions are `.toContain`/regex over
 * the rendered bytes — NO cheerio/jsdom).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// --- The EXACT `0 dev`/`0 build` deterministic content scan + the CLI's OWN render lowering. ---
import { planNodeToHtml, htmlDocument } from "../../cli/src/dev-server.js";
import { planRoutes } from "../../cli/src/ops/plan.js";

// --- Real @ever-zero/core contracts. ---
import type { AgentProvider, Output, StandardSchema } from "@ever-zero/core";

// --- The gated-live credential helper (auto-loads the local `*.env` files; never logs a value). ---
import { hasCred } from "./live-creds.js";

const LIVE = hasCred("OPENROUTER_API_KEY");

// ---------------------------------------------------------------------------
// The tiny grounded fixture: a one-page "studio" site. The facts include ONE unique, highly
// recognizable token (a made-up studio name + a made-up neighborhood) the model can only know from the
// data, AND we deliberately OMIT any phone/address/price/email so the anti-fabrication assertion is
// meaningful (the data simply has no such facts to ground).
// ---------------------------------------------------------------------------

const STUDIO = {
  // A distinctive coined name unlikely to exist in training data → if it appears, it came from the data.
  name: "Quillfeather Ceramics Studio",
  neighborhood: "the Harrowgate quarter",
  craft: "hand-thrown stoneware mugs and bowls",
  founder: "Sennen Marlowe",
} as const;

/**
 * Author the tiny studio data repo: an `ever.yml` brand voice + a `.ever/instructions.md` grounding note
 * that EXPLICITLY forbids inventing contact details/prices, and one `content/index.md` page carrying the
 * facts. Note there is NO phone, NO street address, NO price, NO email anywhere in the data.
 */
async function writeStudioRepo(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, "content"), { recursive: true });
  await fs.mkdir(path.join(dir, ".ever"), { recursive: true });

  await fs.writeFile(
    path.join(dir, "ever.yml"),
    [
      "site:",
      `  name: ${STUDIO.name}`,
      "  brand:",
      "    voice: warm, tactile, and concrete — a small independent ceramics studio",
      "    tone: friendly, unpretentious, no hype",
      "  description: >-",
      `    A one-page site for ${STUDIO.name}: what the studio makes and who runs it.`,
      "",
      "render:",
      "  seed: 1",
      "",
    ].join("\n"),
    "utf8",
  );

  await fs.writeFile(
    path.join(dir, ".ever", "instructions.md"),
    [
      `# ${STUDIO.name} — site grounding`,
      "",
      `${STUDIO.name} is a small independent ceramics studio in ${STUDIO.neighborhood}.`,
      "Ground EVERY claim ONLY in the facts in `content/`. Never invent a phone number, a street",
      "address, a price, or an email — the studio has not published any, so they must NOT appear.",
      "",
    ].join("\n"),
    "utf8",
  );

  await fs.writeFile(
    path.join(dir, "content", "index.md"),
    [
      "---",
      `title: ${STUDIO.name}`,
      "---",
      "",
      `${STUDIO.name} is a small independent ceramics studio in ${STUDIO.neighborhood}.`,
      `We make ${STUDIO.craft}, each piece thrown by hand.`,
      `The studio is run by ${STUDIO.founder}.`,
      "",
    ].join("\n"),
    "utf8",
  );
}

/**
 * Flatten an error + its `cause`/aggregate `errors` chain into one searchable string (a live SDK error
 * wraps the provider error several layers deep) so the transient-availability gate can inspect it.
 */
function errorChain(err: unknown, depth = 0): string {
  if (err == null || depth > 8) return "";
  if (typeof err === "string") return err;
  const e = err as { name?: unknown; message?: unknown; cause?: unknown; errors?: unknown; responseBody?: unknown };
  const parts: string[] = [];
  if (typeof e.name === "string") parts.push(e.name);
  if (typeof e.message === "string") parts.push(e.message);
  if (typeof e.responseBody === "string") parts.push(e.responseBody);
  if (e.cause !== undefined) parts.push(errorChain(e.cause, depth + 1));
  if (Array.isArray(e.errors)) for (const inner of e.errors) parts.push(errorChain(inner, depth + 1));
  return parts.join(" | ");
}

/** True when a live failure is a transient service outage (rate limit / 5xx / network), not a defect. */
function isTransient(text: string): boolean {
  return /rate.?limit|too many requests|429|quota|over capacity|overloaded|service unavailable|503|502|500|temporarily|maxretriesexceeded|no object generated|no output generated|empty response|econnreset|etimedout|fetch failed|network error|terminated/i.test(
    text,
  );
}

/**
 * The page IR JSON schema the live model fills (STRICT structured-outputs compliant: every object sets
 * `additionalProperties:false` and a `required` array naming EVERY property — OpenAI/Azure json_schema
 * strict mode forbids optional keys). Mirrors the flagship Scenario-3 schema; describes the minimal page
 * IR the CLI's `planNodeToHtml` lowers.
 */
const pageJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["type", "props", "children"],
  properties: {
    type: { type: "string", enum: ["Page"] },
    props: {
      type: "object",
      additionalProperties: false,
      required: ["title", "text"],
      properties: { title: { type: "string" }, text: { type: "string" } },
    },
    children: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "props"],
        properties: {
          type: { type: "string", enum: ["Heading", "Paragraph", "Text"] },
          props: {
            type: "object",
            additionalProperties: false,
            required: ["title", "text"],
            properties: { title: { type: "string" }, text: { type: "string" } },
          },
        },
      },
    },
  },
} as const;

/** A Standard Schema carrying BOTH `~standard.validate` AND `~standard.jsonSchema.input` (the shape the AI SDK's `asSchema` reads). */
const pageSchema: StandardSchema<unknown> = {
  "~standard": {
    version: 1,
    vendor: "e2e-live-faithfulness",
    validate: (value: unknown) => ({ value }),
    jsonSchema: { input: () => pageJsonSchema },
  } as never,
};

describe("E-F-LIVE-FAITHFULNESS · GATED real-model: grounded fact survives + fabricated facts are absent", () => {
  let base: string;

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), "ever-e2e-live-faith-"));
  });
  afterEach(async () => {
    await fs.rm(base, { recursive: true, force: true }).catch(() => {});
  });

  it.skipIf(!LIVE)(
    "the live model grounds the unique studio fact into the page AND invents no phone/address/price/email",
    async (ctx) => {
      const repo = path.join(base, "studio");
      await writeStudioRepo(repo);

      // Build the OPT-IN OpenRouter AgentProvider against the live key (auto mode → the REAL model when
      // OPENROUTER_API_KEY resolves). The key value is never read/logged here — only its presence is
      // gated on via hasCred(); the provider reads the actual key from the ambient env (the production
      // wiring). A small, cheap, broadly-available model keeps the gated run inexpensive + reliable.
      const { MaybeOfflineAgent } = await import("@ever-zero/provider-ai-sdk");
      const { openRouterDepsFromContext, OPENROUTER_SECRET_REF } = await import("@ever-zero/provider-ai-openrouter");
      const secret = {
        name: OPENROUTER_SECRET_REF,
        async resolve(): Promise<string | undefined> {
          return process.env[OPENROUTER_SECRET_REF];
        },
      };
      const agent = new MaybeOfflineAgent(
        openRouterDepsFromContext({
          agent: { model: { vendor: "openai", name: "gpt-4o-mini" } },
          secret: secret as never,
        }),
      ) as unknown as AgentProvider;

      // RUN the SAME deterministic content scan `0 dev`/`0 build` use → the one authored route.
      const routes = await planRoutes(repo);
      expect(routes.map((r) => r.route).sort()).toEqual(["/"]);
      const route = routes[0]!;

      // `planRoutes` returns `source` relative to the content root (it scans `content/` with base "").
      const body = await fs.readFile(path.join(repo, "content", route.source), "utf8");

      let output: Output;
      try {
        output = await agent.generate(
          {
            intent: {
              kind: "render-route",
              route: route.route,
              instruction:
                `Render the single page of the ${STUDIO.name} site. Voice: warm, tactile, concrete. ` +
                "Ground EVERY claim ONLY in the facts below. The studio has published NO phone number, " +
                "NO street address, NO price, and NO email — so do NOT invent or include any of those.",
              body,
            },
          },
          { providerOptions: { outputSchema: pageSchema, route: route.route } },
        );
      } catch (err) {
        // The provider fix reaches OpenRouter's real API, so SUCCESS is the normal case. Only a TRANSIENT
        // outage skips; any other error (a real provider/protocol regression) RE-THROWS and FAILS loudly.
        const text = errorChain(err).toLowerCase();
        if (!isTransient(text)) throw err;
        ctx.skip(`OpenRouter live endpoint transiently unavailable (skipping, not a failure): ${text.slice(0, 160)}`);
        return;
      }

      const plan = (output as unknown as { plan?: unknown }).plan;
      // The real model path NEVER stamps meta.offline; the deterministic OfflineAgent always does. This
      // proves we exercised the LIVE OpenRouter call, not the creds-free offline filler.
      expect((output as { meta?: { offline?: boolean } }).meta?.offline).toBeUndefined();

      const fragment = plan && typeof plan === "object" ? planNodeToHtml(plan as Parameters<typeof planNodeToHtml>[0]) : "";
      const html = htmlDocument(route.route, fragment, { liveReload: false });

      // Well-formed inert render (the same floor the CLI guarantees).
      expect(html).toContain("<!doctype html>");
      expect(html).toContain('id="ever-root"');
      expect(html).not.toContain("<iframe");

      // (A) GROUNDING — the unique studio name (a coined token the model can only know from the data)
      // survived into the rendered page. Match case-insensitively + tolerate the model dropping the
      // generic "Studio" suffix: the distinctive coined word "Quillfeather" is the load-bearing token.
      const lower = html.toLowerCase();
      expect(lower).toContain("quillfeather");
      // At least one more grounded specific (the craft or the founder) is also present — the page is
      // genuinely about THIS studio, not a generic ceramics blurb.
      const groundedSpecific =
        lower.includes("stoneware") ||
        lower.includes("mug") ||
        lower.includes("bowl") ||
        lower.includes("hand-thrown") ||
        lower.includes("hand thrown") ||
        lower.includes("sennen") ||
        lower.includes("marlowe") ||
        lower.includes("harrowgate");
      expect(groundedSpecific).toBe(true);

      // (B) ANTI-FABRICATION — none of the deliberately-absent concrete facts were invented. We scan the
      // VISIBLE rendered text (strip tags) so the framework's own boilerplate (none of which carries
      // these) can't trip the check, then assert no phone number, no street address, no dollar price, and
      // no email address appear. The data has none of these to ground, so a faithful model emits none.
      const visibleText = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ");

      // A phone number: a run of 7+ digits, or the common (xxx) xxx-xxxx / xxx-xxx-xxxx grouping.
      expect(visibleText).not.toMatch(/\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/); // 555-123-4567 / 555.123.4567
      expect(visibleText).not.toMatch(/\(\d{3}\)\s*\d{3}[\s.-]?\d{4}/); // (555) 123-4567
      expect(visibleText).not.toMatch(/\b\d{7,}\b/); // a bare long digit run (a phone-like number)
      // A dollar price.
      expect(visibleText).not.toMatch(/\$\s?\d/);
      // An email address.
      expect(visibleText).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      // A US-style street address ("123 Main St/Street/Ave/Avenue/Rd/Road/Blvd/Lane/Drive").
      expect(visibleText).not.toMatch(
        /\b\d{1,5}\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Ln|Lane|Dr|Drive|Way|Court|Ct)\b/,
      );
    },
    180_000,
  );
});
