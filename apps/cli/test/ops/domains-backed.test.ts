/**
 * 052-domains verb backing (FR-009, NFR-004/NFR-006) — the EXISTING `0 domains` verbs are BACKED
 * through `DeployOps.domainsEx` (the DomainsOpsExtension facade over the resolved
 * `DomainsProvider`), not re-added:
 *  • each action routes 1:1 to the matching provider method (ls/add/rm/verify/attach/detach);
 *  • the creds-free DEFAULT (the local file store over the injected resolver) drives the full
 *    add → verify (REAL fake-DNS match) → attach flow end-to-end with ZERO credentials (FR-018),
 *    persisted across DeployOps instances (the one-shot CLI reality);
 *  • an EXPLICIT ever.yml `domains.provider:` selection that did not resolve raises the typed
 *    DomainsProviderNotProvisionedError — never a fabricated success (NFR-006);
 *  • the LEGACY `DeployTargetOps.domains(action) → string[]` signature stays callable and its
 *    typed not-provisioned path is UNCHANGED (NFR-004 — improve-never-remove).
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import {
  DeployOps,
  DeployTargetNotProvisionedError,
  DomainsProviderKernelRef,
  DomainsProviderNotProvisionedError,
  domainsOpsExtensionOf,
} from "../../src/ops/deploy-ops.js";
import type { Domain, DomainsProvider, DnsResolver } from "@ever-zero/core";
import { createLocalDomainsProvider } from "@ever-zero/core";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempCwd(): string {
  const dir = mkdtempSync(join(tmpdir(), "ever-domains-cli-"));
  tempDirs.push(dir);
  return dir;
}

/** A programmable fake resolver (the creds-free verify driver). */
function fakeDns(): DnsResolver & { publish(name: string, value: string): void } {
  const txt = new Map<string, string>();
  return {
    publish: (name, value) => void txt.set(name, value),
    resolveTxt: async (name) => (txt.has(name) ? [txt.get(name)!] : []),
    resolveCname: async () => null,
  };
}

describe("domainsEx routes 1:1 to the resolved DomainsProvider (FR-009)", () => {
  it("ls/add/rm/verify/attach/detach each call the matching provider method", async () => {
    const stub: Domain = {
      id: "d1",
      name: "example.com",
      status: "pending",
      challenge: { method: "dns-txt", recordName: "_ever-challenge.example.com", recordValue: "ever-verify=x" },
      attachedProjectIds: [],
      createdAt: "t",
      updatedAt: "t",
    };
    const provider = {
      add: vi.fn(async () => stub),
      list: vi.fn(async () => [stub]),
      verify: vi.fn(async () => stub),
      attach: vi.fn(async () => stub),
      detach: vi.fn(async () => stub),
      remove: vi.fn(async () => undefined),
    } satisfies DomainsProvider;
    const ops = new DeployOps({ cwd: tempCwd(), domainsProvider: provider });

    expect(await ops.domainsEx("ls")).toEqual([stub]);
    expect(provider.list).toHaveBeenCalledTimes(1);
    expect(await ops.domainsEx("add", "example.com")).toEqual([stub]);
    expect(provider.add).toHaveBeenCalledWith("example.com", undefined);
    await ops.domainsEx("verify", "example.com");
    expect(provider.verify).toHaveBeenCalledWith("example.com");
    await ops.domainsEx("attach", "example.com", ["proj-a"]);
    expect(provider.attach).toHaveBeenCalledWith("example.com", ["proj-a"]);
    await ops.domainsEx("detach", "example.com", ["proj-a"]);
    expect(provider.detach).toHaveBeenCalledWith("example.com", ["proj-a"]);
    await ops.domainsEx("rm", "example.com");
    expect(provider.remove).toHaveBeenCalledWith("example.com");

    // The vendored DomainsOpsExtension shape is satisfied by the adapter.
    const ext = domainsOpsExtensionOf(ops);
    await ext.domains("ls");
    expect(provider.list).toHaveBeenCalledTimes(3); // ls + the rm re-list + this one
  });

  it("threads the `--method dns-cname` DomainAddOptions through to provider.add (FR-002)", async () => {
    const stub: Domain = {
      id: "d2",
      name: "cname.example.com",
      status: "pending",
      challenge: {
        method: "dns-cname",
        recordName: "_ever-challenge.cname.example.com",
        recordValue: "verify.ever.example",
      },
      attachedProjectIds: [],
      createdAt: "t",
      updatedAt: "t",
    };
    const add = vi.fn(async () => stub);
    const provider = {
      add,
      list: vi.fn(async () => []),
      verify: vi.fn(async () => stub),
      attach: vi.fn(async () => stub),
      detach: vi.fn(async () => stub),
      remove: vi.fn(async () => undefined),
    } satisfies DomainsProvider;
    const ops = new DeployOps({ cwd: tempCwd(), domainsProvider: provider });

    // The 4th arg (DomainAddOptions) reaches provider.add — the CLI's `--method` leg (052 FR-002).
    const [minted] = await ops.domainsEx("add", "cname.example.com", undefined, {
      method: "dns-cname",
    });
    expect(add).toHaveBeenCalledWith("cname.example.com", { method: "dns-cname" });
    expect(minted!.challenge.method).toBe("dns-cname");

    // The vendored adapter carries the same 4th arg through (byte-for-byte contract shape).
    const ext = domainsOpsExtensionOf(ops);
    await ext.domains("add", "cname.example.com", undefined, { method: "dns-cname" });
    expect(add).toHaveBeenLastCalledWith("cname.example.com", { method: "dns-cname" });
  });

  it("mints a REAL CNAME challenge end-to-end through the creds-free default (FR-002)", async () => {
    const cwd = tempCwd();
    const provider = createLocalDomainsProvider({
      file: join(cwd, ".ever", "domains.json"),
      dnsResolver: fakeDns(),
    });
    const ops = new DeployOps({ cwd, domainsProvider: provider });
    const [cname] = await ops.domainsEx("add", "cname.acme.com", undefined, {
      method: "dns-cname",
    });
    expect(cname!.challenge.method).toBe("dns-cname");
  });

  it("add/verify/attach without a <domain> fail with a usage error, not a fabricated success", async () => {
    const ops = new DeployOps({ cwd: tempCwd() });
    await expect(ops.domainsEx("add")).rejects.toThrow(/requires a <domain>/);
    await expect(ops.domainsEx("verify")).rejects.toThrow(/requires a <domain>/);
  });
});

describe("the creds-free DEFAULT end-to-end (FR-018 — zero credentials)", () => {
  it("add → verify (REAL fake-DNS match) → attach succeeds and persists across invocations", async () => {
    const cwd = tempCwd();
    const dns = fakeDns();
    // The default provider shape the resolution falls back to — same store file the CLI would use;
    // the resolver is injected so the REAL-match gate is exercised offline.
    const provider = createLocalDomainsProvider({
      file: join(cwd, ".ever", "domains.json"),
      dnsResolver: dns,
    });
    const ops = new DeployOps({ cwd, domainsProvider: provider });

    const [added] = await ops.domainsEx("add", "Careers.Acme.com");
    expect(added!.name).toBe("careers.acme.com"); // normalized
    expect(added!.status).toBe("pending");
    expect(added!.challenge.recordName).toBe("_ever-challenge.careers.acme.com");

    // Not published yet → an HONEST failed, never verified (NFR-006).
    const [failed] = await ops.domainsEx("verify", "careers.acme.com");
    expect(failed!.status).toBe("failed");

    // The user publishes the record → verify flips on the REAL match.
    dns.publish(added!.challenge.recordName, added!.challenge.recordValue);
    const [verified] = await ops.domainsEx("verify", "careers.acme.com");
    expect(verified!.status).toBe("verified");

    const [attached] = await ops.domainsEx("attach", "careers.acme.com", ["acme-careers"]);
    expect(attached!.attachedProjectIds).toEqual(["acme-careers"]);

    // A SECOND ops over the same cwd store (the next one-shot invocation) sees the pool.
    const later = new DeployOps({
      cwd,
      domainsProvider: createLocalDomainsProvider({ file: join(cwd, ".ever", "domains.json"), dnsResolver: dns }),
    });
    const pool = await later.domainsEx("ls");
    expect(pool).toHaveLength(1);
    expect(pool[0]!.status).toBe("verified");
  });

  it("attach with no project falls back to the `0 link` binding; none bound ⇒ a clear usage error", async () => {
    const cwd = tempCwd();
    const dns = fakeDns();
    const provider = createLocalDomainsProvider({ dnsResolver: dns });
    const ops = new DeployOps({ cwd, domainsProvider: provider });
    const [added] = await ops.domainsEx("add", "example.com");
    dns.publish(added!.challenge.recordName, added!.challenge.recordValue);
    await ops.domainsEx("verify", "example.com");

    await expect(ops.domainsEx("attach", "example.com")).rejects.toThrow(/needs a project/);

    writeFileSync(join(cwd, "ever.yml"), "link:\n  project: acme-careers\n", "utf8");
    const [attached] = await ops.domainsEx("attach", "example.com");
    expect(attached!.attachedProjectIds).toEqual(["acme-careers"]);
  });

  it("with NO injected provider and NO selection, the verbs use the local default (never not-provisioned)", async () => {
    const cwd = tempCwd();
    const ops = new DeployOps({ cwd });
    // No provider injected, no registry, no ever.yml — the creds-free default answers `ls` honestly.
    expect(await ops.domainsEx("ls")).toEqual([]);
    const [added] = await ops.domainsEx("add", "example.com");
    expect(added!.status).toBe("pending"); // tracked locally in <cwd>/.ever/domains.json
  });
});

describe("the typed not-provisioned paths (FR-009, NFR-004/NFR-006)", () => {
  it("an EXPLICIT `domains.provider:` selection that did not resolve raises the typed error", async () => {
    const cwd = tempCwd();
    writeFileSync(join(cwd, "ever.yml"), "domains:\n  provider: acme-live-domains\n", "utf8");
    const ops = new DeployOps({ cwd });
    const err = await ops.domainsEx("ls").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DomainsProviderNotProvisionedError);
    expect((err as DomainsProviderNotProvisionedError).selection).toBe("acme-live-domains");
    expect((err as DomainsProviderNotProvisionedError).code).toBe("domains-provider-not-provisioned");
  });

  it("the kernel token id lines up with the shared `ever.domains` contract id (FR-015)", () => {
    expect(DomainsProviderKernelRef.id).toBe("ever.domains");
  });

  it("the LEGACY DeployTargetOps.domains signature stays callable + its not-provisioned path intact", async () => {
    // Target-backed legacy path: unchanged delegation.
    const target = makeFakeDeployTarget();
    const spy = vi.spyOn(target, "domains");
    const backed = new DeployOps({ cwd: tempCwd(), target });
    const legacy = await backed.domains("ls");
    expect(spy).toHaveBeenCalledWith("ls", undefined);
    expect(legacy).toContain("example.com"); // still readonly string[]

    // No target ⇒ the SAME typed error as before (improve-never-remove).
    const unprovisioned = new DeployOps({ cwd: tempCwd() });
    await expect(unprovisioned.domains("ls")).rejects.toBeInstanceOf(DeployTargetNotProvisionedError);
    await expect(unprovisioned.alias("rndr_001", "example.com")).rejects.toBeInstanceOf(
      DeployTargetNotProvisionedError,
    );
  });
});
