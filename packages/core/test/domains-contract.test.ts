/**
 * 052-domains contract tests — the `DomainsProvider` invariants (I1..I9) driven creds-free through
 * the LOCAL reference provider over the programmable fake `DnsResolver`:
 *   • add is idempotent on a NORMALIZED name (I1, FR-001/FR-003) and mints a dns-txt challenge by
 *     default (FR-002) with a ≥128-bit token (I4);
 *   • verify flips to `verified` ONLY on a REAL resolver match, `failed` on a clean no-record, and
 *     SURFACES a resolver fault distinctly — never a fabricated status (I2/I8, FR-006/FR-014,
 *     NFR-002/NFR-006); it is idempotent + pollable (I3, NFR-008);
 *   • attach is gated on verification (typed `not-verified`), fans out to many projects (I4/FR-011)
 *     and is metadata-only; remove rejects while attached (`still-attached`, FR-007);
 *   • the interface exposes NO register/purchase/transfer (I6, FR-017);
 *   • invalid names reject with the typed `invalid-name` (FR-016; wildcards rejected — the shipped
 *     provisional default); IDN → punycode (FR-001);
 *   • the optional file store persists the pool across provider instances (the CLI's one-shot flow).
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { createLocalDomainsProvider, hasDomainsSnapshot } from "../src/domains/local-provider.js";
import { DnsResolutionFault, DomainOperationError } from "../src/domains/errors.js";
import { normalizeDomainName } from "../src/domains/normalize.js";
import { fakeDnsResolver } from "./fixtures/dns-fake.js";

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function makeProvider(file?: string) {
  const dns = fakeDnsResolver();
  const provider = createLocalDomainsProvider({ dnsResolver: dns, ...(file ? { file } : {}) });
  return { dns, provider };
}

describe("normalize (FR-001/FR-016)", () => {
  it("lowercases and resolves case-different inputs to one canonical name", () => {
    expect(normalizeDomainName("Example.COM")).toBe("example.com");
    expect(normalizeDomainName("example.com.")).toBe("example.com"); // trailing-dot punctuation
  });

  it("maps an IDN to its punycode xn-- form", () => {
    expect(normalizeDomainName("münchen.de")).toBe("xn--mnchen-3ya.de");
  });

  it("rejects wildcards, IP literals, single labels, and malformed names with typed invalid-name", () => {
    for (const bad of ["*.example.com", "192.168.0.1", "::1", "localhost", "", "exa mple.com", "-bad-.com", "https://example.com/x"]) {
      let caught: unknown;
      try {
        normalizeDomainName(bad);
      } catch (err) {
        caught = err;
      }
      expect(caught, `expected "${bad}" to be rejected`).toBeInstanceOf(DomainOperationError);
      expect((caught as DomainOperationError).reason).toBe("invalid-name");
    }
  });
});

describe("DomainsProvider.add (FR-002/FR-003, I1/I4)", () => {
  it("tracks a new domain as pending with a dns-txt challenge by default", async () => {
    const { provider } = makeProvider();
    const d = await provider.add("Careers.Acme.com");
    expect(d.name).toBe("careers.acme.com"); // normalized before storage (I1)
    expect(d.status).toBe("pending");
    expect(d.verifiedAt).toBeUndefined(); // I2
    expect(d.attachedProjectIds).toEqual([]); // I3
    expect(d.challenge.method).toBe("dns-txt"); // FR-002 shipped default
    expect(d.challenge.recordName).toBe("_ever-challenge.careers.acme.com");
    // I4: the token carries ≥128 bits of entropy (32 hex chars).
    expect(d.challenge.recordValue).toMatch(/^ever-verify=[0-9a-f]{32}$/);
  });

  it("is idempotent on a normalized name — one row, the SAME claim (I1, scenario 13)", async () => {
    const { provider } = makeProvider();
    const first = await provider.add("example.com");
    const again = await provider.add("EXAMPLE.COM.");
    expect(again.id).toBe(first.id);
    expect(again.challenge.recordValue).toBe(first.challenge.recordValue); // challenge not re-minted
    expect(await provider.list()).toHaveLength(1);
  });

  it("mints a dns-cname challenge when asked (FR-002)", async () => {
    const { provider } = makeProvider();
    const d = await provider.add("example.com", { method: "dns-cname" });
    expect(d.challenge.method).toBe("dns-cname");
    expect(d.challenge.recordValue).toMatch(/^[0-9a-f]{32}\.dcv\.ever\.internal$/);
  });

  it("exposes NO register/purchase/transfer operation (FR-017, I6 — add-existing-only)", () => {
    const { provider } = makeProvider();
    for (const forbidden of ["register", "purchase", "transfer", "buy"]) {
      expect((provider as unknown as Record<string, unknown>)[forbidden]).toBeUndefined();
    }
  });
});

describe("DomainsProvider.verify (FR-006/FR-014, I2/I3/I8 — the honesty rule)", () => {
  it("stays failed while the record is unpublished, then verifies on a REAL match (scenarios 2/3)", async () => {
    const { dns, provider } = makeProvider();
    const d = await provider.add("careers.acme.com");

    // (a) not yet published → clean no-record → failed, safely re-checkable — never verified.
    const failed = await provider.verify("careers.acme.com");
    expect(failed.status).toBe("failed");
    expect(failed.verifiedAt).toBeUndefined(); // I2

    // (b) the user publishes the WRONG value → still no match.
    dns.publishTxt(d.challenge.recordName, "ever-verify=not-the-token");
    expect((await provider.verify("careers.acme.com")).status).toBe("failed");

    // (c) the REAL record lands → verified + verifiedAt (a genuine resolver match).
    dns.publishTxt(d.challenge.recordName, d.challenge.recordValue);
    const verified = await provider.verify("careers.acme.com");
    expect(verified.status).toBe("verified");
    expect(verified.verifiedAt).toBeTruthy(); // I2
  });

  it("is idempotent + pollable: re-verify re-confirms and keeps verifiedAt stable (I3, NFR-008)", async () => {
    const { dns, provider } = makeProvider();
    const d = await provider.add("example.com");
    dns.publishTxt(d.challenge.recordName, d.challenge.recordValue);
    const first = await provider.verify("example.com");
    const again = await provider.verify("example.com");
    expect(again.status).toBe("verified");
    expect(again.verifiedAt).toBe(first.verifiedAt);
    expect(again.challenge).toEqual(d.challenge); // polling never mutates the challenge
  });

  it("verifies a dns-cname challenge on the real target (trailing-dot/case-insensitive)", async () => {
    const { dns, provider } = makeProvider();
    const d = await provider.add("example.com", { method: "dns-cname" });
    dns.publishCname(d.challenge.recordName, `${d.challenge.recordValue.toUpperCase()}.`);
    expect((await provider.verify("example.com")).status).toBe("verified");
  });

  it("SURFACES a resolver fault distinctly — not a clean failed, no status change (FR-014)", async () => {
    const { dns, provider } = makeProvider();
    const d = await provider.add("example.com");
    dns.publishTxt(d.challenge.recordName, d.challenge.recordValue);
    await provider.verify("example.com"); // verified

    dns.fault(d.challenge.recordName);
    await expect(provider.verify("example.com")).rejects.toBeInstanceOf(DnsResolutionFault);
    // The fault did NOT downgrade the domain (no silent downgrade; no fabricated failed).
    const [after] = await provider.list();
    expect(after!.status).toBe("verified");
  });

  it("a later verify after the record is removed MAY set failed — on-demand only (edge case)", async () => {
    const { dns, provider } = makeProvider();
    const d = await provider.add("example.com");
    dns.publishTxt(d.challenge.recordName, d.challenge.recordValue);
    await provider.verify("example.com");
    dns.unpublish(d.challenge.recordName);
    const rechecked = await provider.verify("example.com");
    expect(rechecked.status).toBe("failed");
    expect(rechecked.verifiedAt).toBeUndefined(); // I2 holds after the downgrade-on-recheck
  });

  it("rejects an untracked name with typed unknown-domain", async () => {
    const { provider } = makeProvider();
    await expect(provider.verify("nope.example.com")).rejects.toMatchObject({
      name: "DomainOperationError",
      reason: "unknown-domain",
    });
  });
});

describe("DomainsProvider.attach/detach/remove (FR-004/FR-007/FR-011, I3/I4/I5)", () => {
  async function verifiedProvider() {
    const { dns, provider } = makeProvider();
    const d = await provider.add("careers.acme.com");
    dns.publishTxt(d.challenge.recordName, d.challenge.recordValue);
    await provider.verify("careers.acme.com");
    return provider;
  }

  it("rejects attaching an UNVERIFIED domain with typed not-verified — nothing written (scenario 5)", async () => {
    const { provider } = makeProvider();
    await provider.add("example.com"); // pending
    await expect(provider.attach("example.com", ["proj"])).rejects.toMatchObject({
      reason: "not-verified",
    });
    const [d] = await provider.list();
    expect(d!.attachedProjectIds).toEqual([]); // I3 — no attachment landed
  });

  it("attaches a verified domain to MANY projects, idempotently (scenarios 4/6, FR-011)", async () => {
    const provider = await verifiedProvider();
    await provider.attach("careers.acme.com", ["acme-careers"]);
    const d = await provider.attach("careers.acme.com", ["acme-careers", "acme-jobs"]);
    expect([...d.attachedProjectIds].sort()).toEqual(["acme-careers", "acme-jobs"]);
    // Re-attach is idempotent — no duplicate ids.
    const again = await provider.attach("careers.acme.com", ["acme-jobs"]);
    expect(again.attachedProjectIds).toHaveLength(2);
  });

  it("detach removes ids idempotently; remove rejects while attached, then succeeds (FR-007)", async () => {
    const provider = await verifiedProvider();
    await provider.attach("careers.acme.com", ["a", "b"]);
    await expect(provider.remove("careers.acme.com")).rejects.toMatchObject({
      reason: "still-attached", // no orphaned registry entry
    });
    await provider.detach("careers.acme.com", ["a", "missing-id"]);
    await provider.detach("careers.acme.com", ["b"]);
    await provider.remove("careers.acme.com");
    expect(await provider.list()).toEqual([]);
  });

  it("fires the attach/detach mirror seam with the DELTA ids only (FR-008)", async () => {
    const dns = fakeDnsResolver();
    const calls: Array<{ op: string; name: string; ids: readonly string[] }> = [];
    const provider = createLocalDomainsProvider({
      dnsResolver: dns,
      mirror: {
        onAttach: (d, ids) => void calls.push({ op: "attach", name: d.name, ids }),
        onDetach: (d, ids) => void calls.push({ op: "detach", name: d.name, ids }),
      },
    });
    const d = await provider.add("example.com");
    dns.publishTxt(d.challenge.recordName, d.challenge.recordValue);
    await provider.verify("example.com");
    await provider.attach("example.com", ["p1"]);
    await provider.attach("example.com", ["p1", "p2"]); // only p2 is new
    await provider.detach("example.com", ["p1"]);
    expect(calls).toEqual([
      { op: "attach", name: "example.com", ids: ["p1"] },
      { op: "attach", name: "example.com", ids: ["p2"] },
      { op: "detach", name: "example.com", ids: ["p1"] },
    ]);
  });
});

describe("local persistence + sync snapshot (FR-018)", () => {
  it("persists the pool to the JSON file so a NEW provider instance sees it (the one-shot CLI flow)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ever-domains-"));
    tempDirs.push(dir);
    const file = join(dir, ".ever", "domains.json");

    const first = makeProvider(file);
    const d = await first.provider.add("example.com");
    first.dns.publishTxt(d.challenge.recordName, d.challenge.recordValue);
    await first.provider.verify("example.com");

    // A fresh instance over the SAME file (a later `0 domains` invocation) sees the verified claim.
    const second = makeProvider(file);
    const pool = await second.provider.list();
    expect(pool).toHaveLength(1);
    expect(pool[0]!.status).toBe("verified");
    expect(pool[0]!.challenge.recordValue).toBe(d.challenge.recordValue);
  });

  it("exposes the sync listSnapshot() the synchronous dashboard render path reads (FR-020)", async () => {
    const { provider } = makeProvider();
    expect(hasDomainsSnapshot(provider)).toBe(true);
    await provider.add("example.com");
    expect(provider.listSnapshot().map((d) => d.name)).toEqual(["example.com"]);
    expect(hasDomainsSnapshot({ list: async () => [] })).toBe(false); // an async-only provider
  });
});
