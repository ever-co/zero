/**
 * @ever-zero/shadow · test/manifest.test.ts — T021 (TDD red-first; R1, FR-015, contract ShadowPluginManifest).
 *
 * The `@ever-zero/shadow` plugin manifest declares `token:"shadow"`, `provides` the six contract
 * interfaces, and LEAST-PRIVILEGE capabilities: `networkHosts` is exactly the origin host(s),
 * `secrets` are referenced by name only, `storage:"unstorage"`. Asserts NO undeclared host and NO
 * secret value embedded in `ever.yml`.
 *
 * RED until T041 lands the plugin entry (`index.ts` is an empty stub; `shadowPlugin`/`SHADOW_TOKEN`/
 * `declaredCapabilities` do not exist yet).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import shadowPlugin, { SHADOW_TOKEN, declaredCapabilities } from "../src/index.js";

describe("ShadowPluginManifest (R1/contract)", () => {
  it("the plugin is a definePlugin value named @ever-zero/shadow", () => {
    expect(shadowPlugin).toBeTruthy();
    expect(shadowPlugin.name).toBe("@ever-zero/shadow");
    expect(typeof shadowPlugin.provides).not.toBe("undefined");
  });

  it("declares token 'shadow'", () => {
    expect(SHADOW_TOKEN).toBe("shadow");
  });

  it("provides the six contract interfaces", () => {
    const provided = declaredCapabilities({ origin: "http://127.0.0.1:8787" }).provides;
    expect(provided).toEqual(
      expect.arrayContaining([
        "ReverseProxyFront",
        "Observer",
        "Learner",
        "ShadowRenderer",
        "ParityScorer",
        "CutoverController",
      ]),
    );
  });

  it("scopes networkHosts to EXACTLY the origin host(s) — least privilege", () => {
    const caps = declaredCapabilities({ origin: "https://shop.acme.example:8443/products" });
    expect(caps.networkHosts).toEqual(["shop.acme.example"]);
    // No wildcard, no undeclared host.
    expect(caps.networkHosts).not.toContain("*");
  });

  it("references secrets by name only and uses unstorage storage", () => {
    const caps = declaredCapabilities({ origin: "http://127.0.0.1:8787", secrets: ["ORIGIN_BASIC_AUTH"] });
    expect(caps.secrets).toEqual(["ORIGIN_BASIC_AUTH"]);
    expect(caps.storage).toBe("unstorage");
  });

  it("the package.json ever manifest embeds NO secret value", () => {
    const pkgUrl = new URL("../package.json", import.meta.url);
    const pkg = JSON.parse(readFileSync(fileURLToPath(pkgUrl), "utf8")) as {
      ever?: { token?: string; needs?: { secrets?: unknown[] } };
    };
    expect(pkg.ever?.token).toBe("shadow");
    // secrets in the manifest are names (strings) — never `key: value` objects with literals.
    for (const s of pkg.ever?.needs?.secrets ?? []) {
      expect(typeof s).toBe("string");
    }
  });
});
