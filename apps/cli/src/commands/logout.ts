/**
 * `0 logout` — forget the stored Ever One login for a host (Ever One parity R108).
 *
 * Removes the key `0 login` kept for the host (`--host`, else `EVER_ONE_HOST`, else the last
 * login's host, else one-app.ever.co) from the owner-only credential store. Ever One has no endpoint for
 * a key to revoke itself, so the key stays valid until it expires — revoke it on the Account → API
 * keys page to end it at once; the result says so. One-shot, never prompts.
 */

import { Flags } from "@oclif/core";
import { hostOrigin, resolveHost, tokenRefFor } from "@ever-zero/ever-one";
import { EverCommand } from "../base-command.js";
import type { CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import { credentialsErrorCode, storeFor, type EverOneDeps } from "../ops/ever-one-session.js";

export default class Logout extends EverCommand {
  static override summary = "Forget the stored Ever One login for a host.";
  static override description =
    "Removes the API key `0 login` kept for the host from the local credential store. Ever One " +
    "keeps the key valid until it expires; revoke it under Account → API keys to end it now.";
  static override examples = ["0 logout", "0 logout --host one.example.com"];
  static override flags = {
    host: Flags.string({
      description: "the Ever One host (default: EVER_ONE_HOST, the last login's host, then one-app.ever.co)",
    }),
  };

  protected override requiresBoot = false;

  protected async oneShot(_ctx: CommandContext): Promise<VerbResult> {
    const { flags } = await this.parse(Logout);
    const store = storeFor(this.everOneDeps);
    let host: string;
    try {
      host =
        flags.host !== undefined
          ? hostOrigin(flags.host)
          : resolveHost({ env: this.everOneDeps.env ?? process.env, storedDefault: await store.defaultHost() });
    } catch (err) {
      return this.fail({ error: "invalid-host", host: flags.host ?? null, message: String(err) }, 2);
    }
    let removed: boolean;
    try {
      removed = await store.delete(host);
    } catch (err) {
      return this.fail({ error: credentialsErrorCode(err), host, message: String(err) }, 1);
    }
    return this.ok({
      phase: "logout",
      host,
      tokenRef: tokenRefFor(host),
      removed,
      note: removed
        ? "The key stays valid on Ever One until it expires; revoke it under Account → API keys to end it now."
        : "No stored login for this host.",
    });
  }

  /** The credential store / env the verb uses (tests inject fakes). */
  protected everOneDeps: EverOneDeps = {};
}
