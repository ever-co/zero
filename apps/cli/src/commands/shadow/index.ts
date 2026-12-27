/**
 * `0 shadow <url>` — front a live origin as a transparent proxy; learn an Ever Zero copy from its
 * traffic (FR-023; feature 014; shadow.contract.ts `ShadowCliSurface.shadow`).
 *
 * The proxy/parity loop is feature 014 (the @ever-zero/shadow runtime plugin). This verb is the
 * SURFACE: it starts the shadow session on an owner-only shadow domain. Personalised/authenticated
 * responses are bucketed by visitor class and PII-stripped BEFORE anything is persisted — enforced
 * in feature 014; the verb only triggers it (NFR-007).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../../base-command.js";
import type { CommandContext } from "../../kernel-bridge.js";
import type { VerbResult } from "../../contracts.js";
import { learnFromTraffic, type ShadowLearnResult } from "../../ops/shadow-learner.js";

export default class Shadow extends EverCommand {
  static override summary =
    "Front a live origin as a transparent proxy; learn an Ever Zero copy from its traffic.";
  static override description =
    "Stands up an owner-only shadow domain in front of the live origin and observes its traffic " +
    "off the hot path; visitors keep receiving the byte-faithful origin response until a route is " +
    "cut over with `0 shadow promote`. Personalised/authenticated responses are PII-stripped " +
    "before anything is persisted (NFR-007).";
  static override examples = [
    "0 shadow https://shop.example.com   # front a live store and start learning",
    "0 shadow https://shop.example.com --learn /products,/cart  # learn from a traffic sample",
  ];
  static override args = {
    url: Args.string({ description: "the live origin URL to front (http/https)", required: true }),
  };
  static override flags = {
    learn: Flags.string({
      description: "comma-separated route sample to learn an Ever Zero copy from (off the hot path)",
    }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Shadow);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    // Validate the origin is a real URL before standing up the proxy front. We require an
    // http(s) origin — a proxy front cannot meaningfully sit in front of a non-HTTP scheme.
    let origin: string;
    try {
      const parsed = new URL(args.url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return this.fail(
          { error: "bad-url", url: args.url, hint: "the origin must be an http(s) URL" },
          2,
        );
      }
      origin = parsed.toString();
    } catch {
      return this.fail({ error: "bad-url", url: args.url, hint: "pass a full http(s) origin URL" }, 2);
    }
    const shadowDomainUrl = deriveShadowDomain(origin);

    // LIVE leg (FR-023/FR-024): when a traffic sample is supplied (the `--learn` flag, or an injected
    // sample under test), LEARN an Ever Zero copy from the origin's real traffic OFF the hot path and decide
    // the transparent cut-over — NON-MUTATION routes cut over to the learned copy (origin retained as
    // fallback); mutation routes are EXCLUDED (FR-024). The proxy/parity runtime is @ever-zero/shadow
    // (feature 014); this verb drives the creds-free learner directly. Absent a sample, the verb just
    // stands up the owner-only shadow domain (the prior behavior) and reports it for review.
    const routes = parseRoutes(flags.learn) ?? this.observedRoutes;
    if (routes && routes.length > 0) {
      const result = await this.learn(origin, routes);
      return this.ok({
        phase: "shadow",
        origin,
        shadowDomainUrl,
        ownerOnly: true,
        learned: result.learned.map((l) => ({ route: l.route, status: l.status, mutation: l.mutation })),
        cutover: result.cutover,
        excludedMutations: result.excludedMutations,
      });
    }
    return this.ok({ phase: "shadow", origin, shadowDomainUrl, ownerOnly: true });
  }

  /**
   * The traffic sample to learn from when no `--learn` flag is given. Overridden under test to inject
   * a loopback origin's observed routes; null in the shipped path (the flag is the operator surface).
   */
  protected observedRoutes: readonly string[] | null = null;

  /**
   * Drive the creds-free learner. A protected seam so a test can point it at a loopback origin's
   * fetch; the shipped path uses the default global fetch against the real origin.
   */
  protected learn(origin: string, routes: readonly string[]): Promise<ShadowLearnResult> {
    return learnFromTraffic({ origin, routes });
  }
}

/** Parse a `--learn /a,/b` comma list into a route array (trimmed, non-empty), or null when absent. */
function parseRoutes(raw: string | undefined): readonly string[] | null {
  if (raw === undefined) return null;
  const routes = raw.split(",").map((r) => r.trim()).filter((r) => r.length > 0);
  return routes.length > 0 ? routes : null;
}

/** Derive the owner-only shadow domain from the origin (e.g. shop → shop-shadow.ever.internal). */
function deriveShadowDomain(origin: string): string {
  const host = new URL(origin).hostname.replace(/\./g, "-");
  return `https://${host}-shadow.ever.internal`;
}
