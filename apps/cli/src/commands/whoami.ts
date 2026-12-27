/**
 * `0 whoami` — who the Ever One key belongs to and what it may do (Ever One parity R108, spec 009
 * §5.5).
 *
 * Calls `GET /v1/ever-auth/whoami` with the resolved key (`EVER_ONE_TOKEN`, else the stored login for
 * the host) and reports the user, the workspace the key is bound to, the role, the key's scopes and
 * expiry, and — with `--project <slug>` — that project. A missing key exits 1 with "run `0 login`";
 * a key Ever One no longer accepts is reported as `signed-out`. Read-only, one-shot.
 */

import { Flags } from "@oclif/core";
import { hostOrigin, isSignedOut, isNotFound, tokenRefFor } from "@ever-zero/ever-one";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { hostedClient, hostedSession, type EverOneDeps } from "../ops/ever-one-session.js";

export default class Whoami extends EverCommand {
  static override summary = "Show who the Ever One key belongs to and what it may do.";
  static override description =
    "Asks Ever One (GET /v1/ever-auth/whoami) about the key in use — EVER_ONE_TOKEN, else the stored " +
    "`0 login` for the host — and reports the user, workspace, role, scopes and expiry.";
  static override examples = ["0 whoami", "0 whoami --project acme-careers", "0 whoami --host one.example.com"];
  static override flags = {
    host: Flags.string({
      description: "the Ever One host (default: EVER_ONE_HOST, the last login's host, then one-app.ever.co)",
    }),
    project: Flags.string({ description: "also resolve this project (by slug)" }),
  };

  protected override requiresBoot = false;

  protected async oneShot(_ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Whoami);
    let explicit: string | undefined;
    try {
      explicit = flags.host !== undefined ? hostOrigin(flags.host) : undefined;
    } catch (err) {
      return this.fail({ error: "invalid-host", host: flags.host, message: String(err) }, 2);
    }
    let session: Awaited<ReturnType<typeof hostedSession>>;
    try {
      session = await hostedSession(this.everOneDeps, explicit);
    } catch (err) {
      return this.fail({ error: "invalid-host", message: String(err), hint: "check EVER_ONE_HOST / --host" }, 2);
    }
    if (session === null) {
      return this.fail({ error: "not-logged-in", hint: "run `0 login` (or set EVER_ONE_TOKEN)" }, 1);
    }
    try {
      const who = await hostedClient(session, this.everOneDeps).whoami(flags.project);
      return this.ok({
        phase: "whoami",
        host: session.host,
        source: session.source,
        tokenRef: session.source === "store" ? tokenRefFor(session.host) : "EVER_ONE_TOKEN",
        user: who.user,
        workspace: who.workspace,
        role: who.role,
        scopes: who.credential.scopes ?? null,
        expiresAt: who.credential.expires_at ?? null,
        project: who.project,
        github: who.github ?? null,
      });
    } catch (err) {
      if (isSignedOut(err)) {
        return this.fail({ error: "signed-out", host: session.host, hint: "run `0 login` again" }, 1);
      }
      if (isNotFound(err) && flags.project !== undefined) {
        return this.fail({ error: "unknown-project", project: flags.project, host: session.host }, 2);
      }
      return this.fail({ error: "whoami-failed", host: session.host, message: String(err) }, 1);
    }
  }

  /** The credential store / env / fetch the verb uses (tests inject fakes). */
  protected everOneDeps: EverOneDeps = {};
}
