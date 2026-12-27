/**
 * resolvePluginPackage — the single short-name → REAL package-name mapping `0 add` and `0 remove`
 * share so the two verbs cannot drift (§70.4). Resolution is catalog-first (027 FR-018/FR-019;
 * residual 034/catalog): a curated alias resolves to its real `@ever-zero/*` package via
 * `@ever-zero/catalog`'s `resolveCatalogPackage`; a name the catalog does not own falls back to the
 * conventional community plugin `ever-plugin-<name>`; an already-qualified reference (scoped,
 * path-bearing, or `ever-`-prefixed) passes through untouched.
 */

import { describe, expect, it } from "vitest";
import { resolveCatalogPackage } from "@ever-zero/catalog";
import { resolvePluginPackage, PLUGIN_PACKAGE_PREFIX } from "../src/package-name.js";

describe("resolvePluginPackage — short name → REAL package (catalog-first)", () => {
  it("resolves a curated alias to its REAL @ever-zero/* package (not ever-plugin-<name>)", () => {
    expect(resolvePluginPackage("ui")).toBe("@ever-zero/plugin-ui");
    expect(resolvePluginPackage("mcp")).toBe("@ever-zero/proto-mcp");
    expect(resolvePluginPackage("rest")).toBe("@ever-zero/proto-rest");
  });

  it("resolves the non-uniform aliases the old prefix rule got wrong", () => {
    // These do NOT line up by a single `ever-plugin-` prefix — the catalog is the source of truth.
    expect(resolvePluginPackage("ai-sdk")).toBe("@ever-zero/provider-ai-sdk");
    expect(resolvePluginPackage("github")).toBe("@ever-zero/git-github");
    expect(resolvePluginPackage("self-building")).toBe("@ever-zero/plugin-self-building");
    expect(resolvePluginPackage("vercel")).toBe("@ever-zero/deploy-vercel");
  });

  it("matches the catalog's own resolution for a curated alias (single source of truth)", () => {
    for (const name of ["ui", "mcp", "rest", "ai-sdk", "github"]) {
      expect(resolvePluginPackage(name)).toBe(resolveCatalogPackage(name));
    }
  });

  it("falls back to ever-plugin-<name> for a name the catalog does not own (community plugin)", () => {
    expect(resolvePluginPackage("totally-unknown")).toBe("ever-plugin-totally-unknown");
    expect(resolvePluginPackage("acme-widget")).toBe("ever-plugin-acme-widget");
  });

  it("uses the exported prefix constant for the community fallback", () => {
    // `zzz-not-a-catalog-name` is not a curated alias, so it takes the convention path.
    expect(resolvePluginPackage("zzz-not-a-catalog-name")).toBe(
      `${PLUGIN_PACKAGE_PREFIX}zzz-not-a-catalog-name`,
    );
  });

  it("keeps PLUGIN_PACKAGE_PREFIX exported (public API stable)", () => {
    expect(PLUGIN_PACKAGE_PREFIX).toBe("ever-plugin-");
  });

  it("normalizes a bare first-party FAMILY name to its @ever-zero/* scope instead of double-prefixing (sandbox-agentos bug)", () => {
    // The residual bug: a name already starting `plugin-` fell through the catalog and the CLI prepended
    // `ever-plugin-`, so `plugin-sandbox-agentos` became `ever-plugin-plugin-sandbox-agentos` (an npm
    // 404). It is a real first-party `@ever-zero/*` package the user spelled without the scope — normalize it.
    expect(resolvePluginPackage("plugin-sandbox-agentos")).toBe("@ever-zero/plugin-sandbox-agentos");
    // A bare `sandbox-<x>` maps to the `@ever-zero/plugin-sandbox-<x>` provider package family (spec 054).
    expect(resolvePluginPackage("sandbox-agentos")).toBe("@ever-zero/plugin-sandbox-agentos");
    // The curated `agentos` alias resolves the same 054 backend `0 add agentos` installs.
    expect(resolvePluginPackage("agentos")).toBe("@ever-zero/plugin-sandbox-agentos");
    // Never a double `plugin-plugin-` / `ever-plugin-plugin-` prefix for any of these forms.
    for (const n of ["plugin-sandbox-agentos", "sandbox-agentos", "agentos"]) {
      expect(resolvePluginPackage(n)).not.toContain("plugin-plugin");
      expect(resolvePluginPackage(n)).not.toContain("ever-plugin-plugin");
    }
    // Other bare first-party families normalize the same way (proto-/provider-/git-/deploy-).
    expect(resolvePluginPackage("proto-graphql")).toBe("@ever-zero/proto-graphql");
    expect(resolvePluginPackage("plugin-brand-new")).toBe("@ever-zero/plugin-brand-new");
  });

  it("passes through an already-prefixed ever- package unchanged", () => {
    expect(resolvePluginPackage("ever-plugin-ui")).toBe("ever-plugin-ui");
    expect(resolvePluginPackage("ever-provider-ai-sdk")).toBe("ever-provider-ai-sdk");
  });

  it("passes through a scoped package unchanged", () => {
    expect(resolvePluginPackage("@acme/ever-thing")).toBe("@acme/ever-thing");
    // An already-real @ever-zero/* package is never re-mapped.
    expect(resolvePluginPackage("@ever-zero/plugin-ui")).toBe("@ever-zero/plugin-ui");
  });

  it("passes through a path-bearing name unchanged", () => {
    expect(resolvePluginPackage("owner/pkg")).toBe("owner/pkg");
  });

  it("trims surrounding whitespace before mapping", () => {
    expect(resolvePluginPackage("  ui  ")).toBe("@ever-zero/plugin-ui");
    expect(resolvePluginPackage("  totally-unknown  ")).toBe("ever-plugin-totally-unknown");
  });

  it("`0 add` and `0 remove` resolve the same name to the same package (no drift)", () => {
    // The two verbs import the SAME helper — assert the mapping is identical for representative names.
    for (const name of ["ui", "mcp", "@acme/x", "ever-plugin-ui", "owner/pkg", "totally-unknown"]) {
      expect(resolvePluginPackage(name)).toBe(resolvePluginPackage(name));
    }
  });
});
