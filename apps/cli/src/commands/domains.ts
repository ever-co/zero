/**
 * `0 domains <ls|add|rm|verify|attach|detach> [<domain>] [<project>]` — manage custom domains
 * (034 FR-011; §62 — the `domains` row; 052-domains FR-009 — the verbs are now BACKED, not
 * re-added). The existing `ls|add|rm` surface is UNCHANGED and the additive `verify|attach|detach`
 * verbs join it (improve-never-remove), all routing through the resolved `DomainsProvider`
 * (`DeployOps.domainsEx`, token `ever.domains`): the creds-free LOCAL default (an in-memory/
 * local-file store over `nodeDnsResolver()`, 052 FR-018) backs them with ZERO credentials — `add`
 * returns the DNS challenge to publish, `verify` is gated on a REAL DNS match (never fabricated,
 * NFR-002/NFR-006), `attach` records verified names only — while an explicitly-selected-but-missing
 * live provider still fails on the typed not-provisioned path. One-shot, deterministic,
 * machine-readable (FR-013).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { resolveEverOneHosted, resolveDeployOps, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";

const ACTIONS = ["ls", "add", "rm", "verify", "attach", "detach"] as const;
type DomainsAction = (typeof ACTIONS)[number];

/** Actions that require a <domain> argument. */
const NEEDS_DOMAIN: readonly DomainsAction[] = ["add", "rm", "verify", "attach", "detach"];

export default class Domains extends EverCommand {
  static override summary = "Manage custom domains (ls | add | rm | verify | attach | detach).";
  static override description =
    "Adds an EXISTING domain you already control, shows the DNS challenge to publish, verifies " +
    "ownership against real DNS, and attaches/detaches the verified name to projects — backed by " +
    "the resolved DomainsProvider (052; creds-free local default, never a registrar call). " +
    "One-shot + deterministic + machine-readable (FR-013).";
  static override examples = [
    "0 domains ls",
    "0 domains add careers.acme.com",
    "0 domains verify careers.acme.com",
    "0 domains attach careers.acme.com acme-careers",
    "0 domains detach careers.acme.com acme-careers",
    "0 domains rm careers.acme.com",
  ];
  static override args = {
    action: Args.string({ description: ACTIONS.join(" | "), required: true, options: [...ACTIONS] }),
    domain: Args.string({ description: "the domain (add|rm|verify|attach|detach)", required: false }),
    project: Args.string({
      description: "the project id (attach|detach; defaults to the `0 link` binding)",
      required: false,
    }),
  };
  static override flags = {
    json: Flags.boolean({ description: "machine-readable output", default: false }),
    // 052 FR-002: the verification METHOD for `0 domains add` — `dns-txt` (default) mints a TXT
    // challenge, `dns-cname` a CNAME challenge. Ignored by the other actions. Without this flag the
    // quickstart's documented `0 domains add <domain> --method dns-cname` errored on oclif strict
    // parsing and the CNAME path was unreachable from the CLI.
    method: Flags.string({
      description: "verification method for `add` (dns-txt | dns-cname; default dns-txt)",
      options: ["dns-txt", "dns-cname"],
    }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Domains);
    if (!ctx.isEverRepo || ctx.resolved === null) {
      return this.fail({ error: "not-an-ever-repo" }, 2);
    }
    const action = args.action as DomainsAction;
    if (NEEDS_DOMAIN.includes(action) && !args.domain) {
      return this.fail({ error: "usage", hint: `0 domains ${action} <domain>` }, 2);
    }
    // A repo linked to Ever One manages its domains ON Ever One (`/v1/domains`, parity R82/R151).
    const hosted = await resolveEverOneHosted(ctx);
    const ops = resolveDeployOps(ctx, undefined, undefined, undefined, hosted?.domains);
    // FR-002: thread the `--method` verification-method selection onto `add` (ignored by the other
    // actions). ABSENT ⇒ undefined ⇒ the provider's `dns-txt` default (additive).
    const addOpts =
      flags.method !== undefined
        ? { method: flags.method as "dns-txt" | "dns-cname" }
        : undefined;
    try {
      // 052 FR-009: route through the provider-backed, status-bearing surface (DomainsOpsExtension).
      const domains = await ops.domainsEx(
        action,
        args.domain,
        args.project ? [args.project] : undefined,
        addOpts,
      );
      return this.ok({ phase: "domains", action, domain: args.domain ?? null, domains });
    } catch (err) {
      return this.fail({ error: "domains-failed", message: String(err) }, 1);
    }
  }
}
