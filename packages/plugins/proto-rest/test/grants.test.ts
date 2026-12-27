/**
 * Grant enforcement over a protocol plugin's declared `needs` (CR-4 — 009 FR-016, NFR-009; 025 FR-016).
 *
 * Each proto plugin declares least-privilege `needs` (REST `{ network: [] }`, llms.txt `{ fs: ['./'] }`).
 * The kernel's `GrantEnforcer` is unit-tested generically elsewhere, but NOTHING asserted that a
 * PROTOCOL plugin's declared `needs` is actually enforceable at its call site — i.e. that the derived
 * grant denies an undeclared net host / fs scope / secret. This closes that gap with a REAL grant built
 * from the real declared `needs` and the real `GrantEnforcer` (no source change, pure test over existing
 * code).
 *
 * NOTE on the field name: the kernel manifest `ResourceNeeds` keys net hosts as `net`; the proto-*
 * plugins' local `ResourceNeeds` use `network`. The kernel grant is what is ENFORCED at runtime, so we
 * derive the grant from the kernel-shaped `needs` (mapping `network` → `net`) — proving the least-
 * privilege declaration is enforceable exactly as the kernel applies it. The `fs` key is identical in
 * both shapes.
 */

import { describe, expect, it } from "vitest";

import {
  grantFromNeeds,
  GrantEnforcer,
  EnvSecretsProvider,
  type ResourceGrant,
} from "@ever-zero/kernel";

import { restContribution } from "../src/index.js";

/** A secrets provider with NOTHING provisioned — so a denied vs not-provisioned split is observable. */
const emptySecrets = new EnvSecretsProvider({});

/** Build the kernel-enforced grant for a plugin from its declared `needs` (network → net mapping). */
function enforcerFor(
  plugin: string,
  needs: { network?: readonly string[]; fs?: readonly string[]; secrets?: readonly string[] },
): { grant: ResourceGrant; enforcer: GrantEnforcer } {
  const grant = grantFromNeeds(plugin, {
    net: needs.network ? [...needs.network] : undefined,
    fs: needs.fs ? [...needs.fs] : undefined,
    secrets: needs.secrets ? [...needs.secrets] : undefined,
  });
  return { grant, enforcer: new GrantEnforcer(grant, emptySecrets) };
}

describe("CR-4 · REST plugin's declared needs { network: [] } is enforceable (FR-016/NFR-009)", () => {
  it("derives an empty-net grant and DENIES any net host", () => {
    // The REST contribution declares `needs.network = []` — the surface needs no outbound network.
    const needs = restContribution().needs!;
    expect(needs.network).toEqual([]);

    const { grant, enforcer } = enforcerFor("@ever-zero/proto-rest", needs);
    expect(grant.net).toEqual([]);

    // Any host is undeclared → denied with the UNDECLARED_RESOURCE kernel error.
    expect(enforcer.allowsNet("api.example.com")).toBe(false);
    expect(() => enforcer.assertNet("api.example.com")).toThrow(/not declared in its manifest/);
    expect(() => enforcer.assertNet("api.example.com")).toThrow(
      expect.objectContaining({ code: "UNDECLARED_RESOURCE" }),
    );
    expect(() => enforcer.assertNet("evil.example")).toThrow();
  });

  it("denies any fs scope when none is declared", () => {
    const { enforcer } = enforcerFor("@ever-zero/proto-rest", restContribution().needs!);
    expect(enforcer.allowsFs("./data")).toBe(false);
    expect(() => enforcer.assertFs("/etc/passwd")).toThrow();
  });

  it("denies any secret name when none is declared (least privilege)", async () => {
    const { enforcer } = enforcerFor("@ever-zero/proto-rest", restContribution().needs!);
    expect(enforcer.allowsSecret("GITHUB_TOKEN")).toBe(false);
    // A denied secret yields an undefined-resolving handle; the provider is never consulted.
    const handle = enforcer.secret("GITHUB_TOKEN");
    expect(await handle.resolve()).toBeUndefined();
    expect((await handle.resolveStatus()).status).toBe("denied");
  });
});

describe("CR-4 · an fs-scoped surface's needs { fs: ['./'] } is enforceable (mirrors llms-txt)", () => {
  // The llms-txt contribution declares `needs.fs = ['./']` (read the data repo to index it; no net, no
  // secrets — NFR-009). proto-rest gains no dep on llms-txt, so we assert the SAME declared value's
  // enforcement directly: the data-repo read is granted, an out-of-tree path / any net / any secret are
  // denied. This proves the fs-scoped least-privilege declaration is enforceable as the kernel applies it.
  const LLMS_TXT_NEEDS = { fs: ["./"] as const };

  it("GRANTS a path inside the declared fs scope and DENIES one outside it", () => {
    const { grant, enforcer } = enforcerFor("@ever-zero/llms-txt", LLMS_TXT_NEEDS);
    expect(grant.fs).toEqual(["./"]);

    // The declared scope `./` itself is granted, as is anything nested under it (the kernel grants a
    // scope `s` for exactly `s` and any `s/...` path — so the data-repo root + its children resolve).
    expect(enforcer.allowsFs("./")).toBe(true);
    expect(enforcer.allowsFs(".//data/jobs/ml-researcher.md")).toBe(true);
    expect(enforcer.assertFs("./")).toBe("./");

    // An absolute, out-of-tree path is undeclared → denied with UNDECLARED_RESOURCE.
    expect(enforcer.allowsFs("/etc/passwd")).toBe(false);
    expect(() => enforcer.assertFs("/etc/passwd")).toThrow(
      expect.objectContaining({ code: "UNDECLARED_RESOURCE" }),
    );
  });

  it("still denies net + secrets (fs-only grant does not widen)", async () => {
    const { enforcer } = enforcerFor("@ever-zero/llms-txt", LLMS_TXT_NEEDS);
    expect(() => enforcer.assertNet("registry.npmjs.org")).toThrow();
    expect((await enforcer.secret("ANY").resolveStatus()).status).toBe("denied");
  });
});
