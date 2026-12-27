/**
 * REGRESSION GUARD (systemic bug found by end-to-end plugin-packaging review): the kernel's on-disk
 * discovery (`packages/kernel/src/discovery/discover.ts#defaultImport`) unwraps `mod.default ?? mod`
 * and REQUIRES it to be a EverPlugin OBJECT with a string `name`; a package whose entry exposes the
 * plugin ONLY under a NAMED export leaves `mod.default` undefined, so a real `0` boot DROPS it.
 * @ever-zero/render-mobile's entry re-exported only `mobileRendererEverPlugin` (named) with NO package
 * `export default`, so `0 add @ever-zero/render-mobile` + boot never bound this opt-in renderer. The entry
 * now re-exports it as the default too — this asserts the exact acceptance the kernel applies.
 */
import { describe, expect, it } from "vitest";
import * as pkg from "../src/index.js";
import pkgDefault from "../src/index.js";
import { mobileRendererEverPlugin } from "../src/plugin.js";

describe("@ever-zero/render-mobile — package default export (kernel defaultImport contract)", () => {
  it("exposes a STATIC EverPlugin object as the package default (name is a string)", () => {
    const plugin = ((pkg as { default?: unknown }).default ?? pkg) as { name?: unknown };
    expect(plugin).not.toBeNull();
    expect(typeof plugin).toBe("object");
    expect(typeof plugin.name).toBe("string");
    expect((plugin.name as string).length).toBeGreaterThan(0);
  });

  it("the default IS the named `mobileRendererEverPlugin` (additive — the named export stays)", () => {
    expect(pkgDefault).toBe(mobileRendererEverPlugin);
  });
});
