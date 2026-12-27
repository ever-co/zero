/**
 * REGRESSION GUARD (systemic bug found by end-to-end plugin-packaging review): the kernel's on-disk
 * discovery (`packages/kernel/src/discovery/discover.ts#defaultImport`) unwraps `mod.default ?? mod`
 * and REQUIRES it to be a EverPlugin OBJECT with a string `name`; a package whose entry exposes the
 * plugin ONLY under a NAMED export leaves `mod.default` undefined, so a real `0` boot DROPS it.
 * @ever-zero/plugin-ui's entry re-exported the plugin ONLY as the named `uiPlugin` (`export { default as
 * uiPlugin }`) with NO package `export default`, so `0 add @ever-zero/plugin-ui` + boot never bound the
 * dashboard. The entry now re-exports the default too — this asserts the acceptance the kernel applies.
 */
import { describe, expect, it } from "vitest";
import * as pkg from "../src/index.js";
import pkgDefault, { uiPlugin, UI_PLUGIN_NAME } from "../src/index.js";

describe("@ever-zero/plugin-ui — package default export (kernel defaultImport contract)", () => {
  it("exposes a STATIC EverPlugin object as the package default, named UI_PLUGIN_NAME", () => {
    const plugin = ((pkg as { default?: unknown }).default ?? pkg) as { name?: unknown };
    expect(plugin).not.toBeNull();
    expect(typeof plugin).toBe("object");
    expect(typeof plugin.name).toBe("string");
    expect(plugin.name).toBe(UI_PLUGIN_NAME);
  });

  it("the default IS the named `uiPlugin` (additive — the named export stays for programmatic callers)", () => {
    expect(pkgDefault).toBe(uiPlugin);
  });
});
