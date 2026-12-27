/**
 * `0 link --watch-data-repo` PROVISIONS the data-repo `push` webhook + revalidation route (spec 031
 * FR-018 / FR-025). Before this the CLI `0 watch` was a LOCAL fs.watch re-render loop only — nothing
 * registered the remote transport, so the self-hosted watch path FR-018 requires was unshipped.
 *
 * This drives the REAL `Link.oneShot(ctx)` command end-to-end over a REAL on-disk ever.yml, so the
 * live CLI seam → runtime `WatchProvisioner.provision()` → `GitProvider.manageWebhook` wiring is
 * exercised, NOT a fresh unit test of the provisioner module:
 *   - with a resolved (fake) host GitProvider webhook manager, `--watch-data-repo` REGISTERS the
 *     data-repo `push` webhook (asserting the manageWebhook call shape + the returned webhookId +
 *     the wired revalidation route) — the FR-018 provisioning that was missing.
 *   - creds-free (no manager — the CLI's default local git floor has no control-plane) it DEGRADES to
 *     a PLAN describing what would be wired, never a silent fake (Principle 8).
 *   - on the `ever.co` target it short-circuits to the native GitHub App (no webhook to register,
 *     nativeGithubApp:true) — FR-009/FR-025.
 *   - WITHOUT the flag, `0 link` is byte-for-byte the prior behavior (no `watch` key) — additive.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from "node:path";
import { makeTmpDir, rmTmpDir, makeEverRepo } from "../fakes.js";
import { LocalGitProvider } from "../../src/git-bridge.js";
import type { CommandContext } from "../../src/kernel-bridge.js";
import type { VerbResult } from "../../src/contracts.js";
import type { WebhookManager, WebhookRegistration } from "@ever-zero/runtime";
import type { WatchProvisionDeps } from "../../src/watch-provision.js";

function makeCtx(dir: string, deployTargetType: string, over: Partial<CommandContext> = {}): CommandContext {
  return {
    cwd: dir,
    isEverRepo: true,
    repo: {
      cwd: dir,
      isEverRepo: true,
      dirState: "ever-repo",
      detectedApp: null,
      everYmlPath: path.join(dir, "ever.yml"),
      everDir: path.join(dir, ".ever"),
    },
    agent: null,
    agentOffline: false,
    resolved: {} as never,
    journal: {} as never,
    git: new LocalGitProvider(dir),
    config: {},
    profile: null,
    deployTargetType,
    log: vi.fn(),
    ...over,
  } as CommandContext;
}

/** Drive the REAL command instance, injecting the watch provisioning deps (the test seam). */
function runLink(
  Cmd: unknown,
  parsedFlags: Record<string, unknown>,
  watchProvisionDeps?: WatchProvisionDeps,
) {
  const inst = new (Cmd as new (a: unknown[], b: unknown) => Record<string, unknown>)([], {});
  inst.parse = async () => ({ args: {}, flags: parsedFlags });
  if (watchProvisionDeps !== undefined) inst.watchProvisionDeps = watchProvisionDeps;
  return (ctx: CommandContext) =>
    (inst.oneShot as (c: CommandContext) => Promise<VerbResult>).call(inst, ctx);
}

/** A fake host GitProvider webhook manager (the §35 `webhooks` capability) that records the call. */
function fakeManager(returnId = "wh_123"): {
  manager: WebhookManager;
  calls: WebhookRegistration[];
} {
  const calls: WebhookRegistration[] = [];
  const manager: WebhookManager = {
    async manageWebhook(input: WebhookRegistration) {
      calls.push(input);
      return { id: returnId };
    },
  };
  return { manager, calls };
}

type WatchReport = {
  target: string;
  webhookId: string | null;
  nativeGithubApp: boolean;
  revalidationRoutePath: string;
  deployHookRegistered: boolean;
  planned: boolean;
  receiverUrl: string;
};

let dir: string;
beforeEach(async () => {
  dir = await makeTmpDir();
  await makeEverRepo(dir, "plugins: []\n");
});
afterEach(async () => {
  await rmTmpDir(dir);
});

describe("0 link --watch-data-repo — provisions the data-repo push webhook + revalidation route (FR-018)", () => {
  it("with a resolved host GitProvider, REGISTERS the `push` webhook + wires the revalidation route", async () => {
    const { manager, calls } = fakeManager("wh_abc");
    const Link = (await import("../../src/commands/link.js")).default;
    const res = await runLink(
      Link,
      { "watch-data-repo": true },
      { manager, deploymentBaseUrl: "https://example.vercel.app", deployHookConfigured: true },
    )(makeCtx(dir, "vercel"));

    expect(res.ok).toBe(true);
    // The REAL manageWebhook was invoked exactly once with the `push` event + the BYPASS secret REF.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.events).toEqual(["push"]);
    expect(calls[0]?.secretEnv).toBe("EVER_REVALIDATE_BYPASS_TOKEN");
    // The webhook receiver is the deployment base + the Ever Zero revalidation route (§62, FR-012).
    expect(calls[0]?.url).toBe("https://example.vercel.app/__ever/revalidate");

    const watch = (res.output as { watch: WatchReport }).watch;
    expect(watch.planned).toBe(false); // a LIVE registration, not a plan
    expect(watch.webhookId).toBe("wh_abc"); // the host-returned id
    expect(watch.nativeGithubApp).toBe(false); // self-hosted Vercel, not ever.co
    expect(watch.revalidationRoutePath).toBe("/__ever/revalidate");
    expect(watch.deployHookRegistered).toBe(true); // the structural re-bake leg is wired
    expect(watch.receiverUrl).toBe("https://example.vercel.app/__ever/revalidate");
  });

  it("creds-free (no resolvable webhook manager) DEGRADES to a PLAN — no webhook id, planned:true", async () => {
    const Link = (await import("../../src/commands/link.js")).default;
    // No watchProvisionDeps: the default local git floor exposes no control-plane (the shipped case).
    const res = await runLink(Link, { "watch-data-repo": true })(makeCtx(dir, "node"));
    expect(res.ok).toBe(true);
    const watch = (res.output as { watch: WatchReport }).watch;
    expect(watch.planned).toBe(true);
    expect(watch.webhookId).toBeNull();
    expect(watch.nativeGithubApp).toBe(false);
    // The plan still names the route + receiver so the operator sees exactly what needs wiring.
    expect(watch.revalidationRoutePath).toBe("/__ever/revalidate");
    expect(watch.receiverUrl).toContain("/__ever/revalidate");
  });

  it("on the ever.co target, short-circuits to the native GitHub App — no webhook registered", async () => {
    const { manager, calls } = fakeManager();
    const Link = (await import("../../src/commands/link.js")).default;
    const res = await runLink(
      Link,
      { "watch-data-repo": true },
      { manager },
    )(makeCtx(dir, "ever.co"));
    expect(res.ok).toBe(true);
    const watch = (res.output as { watch: WatchReport }).watch;
    expect(watch.nativeGithubApp).toBe(true);
    expect(watch.webhookId).toBeNull();
    expect(watch.planned).toBe(false);
    // Native = zero-config: manageWebhook must NOT be called (FR-009).
    expect(calls).toHaveLength(0);
  });

  it("WITHOUT --watch-data-repo, `0 link` is unchanged — no `watch` key on the result (additive)", async () => {
    const { manager } = fakeManager();
    const Link = (await import("../../src/commands/link.js")).default;
    const res = await runLink(Link, {}, { manager })(makeCtx(dir, "vercel"));
    expect(res.ok).toBe(true);
    expect((res.output as Record<string, unknown>).watch).toBeUndefined();
    expect((res.output as { phase: string }).phase).toBe("link");
  });
});
