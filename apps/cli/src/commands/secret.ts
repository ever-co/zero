/**
 * `0 secret <ls|set|rm|get|descriptors>` — manage secret VALUES in the resolved secrets backend
 * (051-secrets-providers, FR-004/FR-007/FR-008; Principle 9).
 *
 * ADDITIVE to `0 env` (which manages by-name REFERENCES in ever.yml): `0 secret` manages VALUES in
 * the ONE `SecretsProviderRef` backend the kernel resolved at boot (chain: plugin winner >
 * host-injected > `EnvSecretsProvider`; FR-002). Honest capability reporting (FR-003, NFR-001):
 *
 *   0 secret ls [--project <p>] [--env <e>]        # names + metadata ONLY — never values
 *   0 secret set <NAME> <value> [--project/--env]  # requires a set-capable backend
 *   0 secret rm <NAME> [--project/--env]           # requires a delete-capable backend
 *   0 secret get <NAME> [--project/--env]          # write-only backend ⇒ the typed write-only report
 *   0 secret descriptors                            # the value-free SecretDescriptor[] form model
 *
 * One-shot + deterministic: exit code + machine-readable output, never a prompt (FR-013, §70.3).
 * `ls` output and every error path are VALUE-FREE by construction; only an explicit `get` against
 * a read-capable backend prints a value (NFR-002).
 */

import { Args, Flags } from "@oclif/core";
import { EverCommand } from "../base-command.js";
import { resolveSecretsBackend, type CommandContext } from "../kernel-bridge.js";
import type { VerbResult } from "../contracts.js";
import type { SecretDescriptor, SecretScope } from "@ever-zero/kernel";
import { EverSecretsOps, SecretsCapabilityUnsupportedError } from "../ops/secrets.js";

const ACTIONS = ["ls", "set", "rm", "get", "descriptors"] as const;
type SecretAction = (typeof ACTIONS)[number];

export default class Secret extends EverCommand {
  static override summary = "Manage secret VALUES in the resolved secrets backend (051).";
  static override description =
    "Manages secret VALUES in the selected secrets backend (`secrets.provider: <id>` in ever.yml — " +
    "the creds-free `ever` sealed store, a write-only sealed vault, or a full-CRUD vault), additive " +
    "to `0 env` which manages by-name REFERENCES. `ls` lists names + metadata only (never values); " +
    "`get` on a write-only backend reports the limitation honestly, never a fake value (FR-003).";
  static override examples = [
    "0 secret ls",
    "0 secret set DATABASE_URL postgres://localhost/dev",
    "0 secret get DATABASE_URL",
    "0 secret rm DATABASE_URL",
    "0 secret descriptors",
  ];
  static override args = {
    action: Args.string({ description: ACTIONS.join(" | "), required: true, options: [...ACTIONS] }),
    name: Args.string({ description: "the secret NAME (set|rm|get)", required: false }),
    value: Args.string({ description: "the secret value (set only; transient, never logged)", required: false }),
  };
  static override flags = {
    project: Flags.string({ description: "per-project scope (SecretScope.project)" }),
    env: Flags.string({ description: "per-environment scope (SecretScope.environment)" }),
    json: Flags.boolean({ description: "machine-readable output", default: false }),
  };

  protected async oneShot(ctx: CommandContext): Promise<VerbResult> {
    const { args, flags } = await this.parse(Secret);
    if (!ctx.isEverRepo) {
      return this.fail({ error: "not-an-ever-repo", hint: "run `0 init` first" }, 2);
    }
    const action = args.action as SecretAction;
    const scope: SecretScope | undefined =
      flags.project !== undefined || flags.env !== undefined
        ? {
            ...(flags.project !== undefined ? { project: flags.project } : {}),
            ...(flags.env !== undefined ? { environment: flags.env } : {}),
          }
        : undefined;

    // The ONE boot-resolved backend (FR-002, NFR-007) + its provenance for honest reporting.
    const resolution = resolveSecretsBackend(ctx);
    if (resolution === null) {
      return this.fail(
        { error: "secrets-backend-unresolved", hint: "boot failed — check ever.yml (`0 validate`)" },
        2,
      );
    }
    const backend = {
      source: resolution.source,
      ...(resolution.selected !== undefined ? { selected: resolution.selected } : {}),
    };
    const ops = new EverSecretsOps(resolution.provider);

    try {
      switch (action) {
        case "ls": {
          // Names + non-secret metadata ONLY — never a value (NFR-002, invariant I7).
          const secrets = await ops.ls(scope);
          return this.ok({ action: "ls", backend, scope: scope ?? null, secrets });
        }
        case "set": {
          if (!args.name || args.value === undefined) {
            return this.fail({ error: "usage", hint: "0 secret set <NAME> <value>" }, 2);
          }
          await ops.set(args.name, args.value, scope);
          // Report the NAME only — the value is transient and never echoed (NFR-002).
          return this.ok({ action: "set", backend, name: args.name, scope: scope ?? null });
        }
        case "rm": {
          if (!args.name) return this.fail({ error: "usage", hint: "0 secret rm <NAME>" }, 2);
          await ops.rm(args.name, scope);
          return this.ok({ action: "rm", backend, name: args.name, scope: scope ?? null });
        }
        case "get": {
          if (!args.name) return this.fail({ error: "usage", hint: "0 secret get <NAME>" }, 2);
          const resolutionStatus = await ops.get(args.name, scope);
          if (resolutionStatus.status === "write-only") {
            // The HONEST write-only report (FR-003): set in the backend; not readable here.
            return this.fail(
              {
                error: "write-only-backend",
                action: "get",
                backend,
                name: args.name,
                hint:
                  backend.selected !== undefined && ["ever-one", "provider-secrets-ever-one"].includes(backend.selected)
                    ? "Ever One exports a value only to an admin/owner, with a key that has project:secrets " +
                      "(`0 login --scope project:secrets`), only for secrets ever.yml references as `secret:NAME`, " +
                      "and never from a write-only backend such as GitHub Actions secrets"
                    : "this backend seals values one-way — the secret may be set (`0 secret set`) and listed (`0 secret ls`) but its value cannot be read back",
              },
              2,
            );
          }
          if (resolutionStatus.status !== "provisioned") {
            return this.fail(
              { error: "not-provisioned", action: "get", backend, name: args.name },
              2,
            );
          }
          return this.ok({ action: "get", backend, name: args.name, value: resolutionStatus.value });
        }
        case "descriptors": {
          // The value-free SecretDescriptor[] form model (FR-008): every granted `needs.secrets`
          // NAME across the booted plugins, grouped by its declaring plugin — nothing else, no value.
          return this.ok({ action: "descriptors", backend, descriptors: this.collectDescriptors(ctx) });
        }
        default:
          return this.fail({ error: "unknown-action", action }, 2);
      }
    } catch (err) {
      if (err instanceof SecretsCapabilityUnsupportedError) {
        // The honest limitation report (FR-007): the verb names the missing capability, exit 2.
        return this.fail(
          { error: "capability-unsupported", capability: err.capability, backend, message: err.message },
          2,
        );
      }
      return this.fail({ error: "secret-failed", action, message: String(err) }, 1);
    }
  }

  /**
   * Fold the booted plugins' granted `needs.secrets` NAMES into value-free `SecretDescriptor[]`
   * (FR-008): name + the declaring plugin as the `group`. Deterministic, creds-free, and — by
   * construction — carries no value field (NFR-002).
   */
  private collectDescriptors(ctx: CommandContext): readonly SecretDescriptor[] {
    const out: SecretDescriptor[] = [];
    const seen = new Set<string>();
    for (const [plugin, grant] of ctx.resolved?.grants ?? []) {
      for (const secret of grant.secrets ?? []) {
        const key = `${plugin}:${secret.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ name: secret.name, group: plugin, required: true });
      }
    }
    return out;
  }
}
