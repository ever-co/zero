/** 073 T007. Isolated origin, real reloads, no remote server or account. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const entry = new URL("../../../plugin-runtime-eve/test/embedded-browser.mjs", import.meta.url);
const result = await build({
  entryPoints: [fileURLToPath(entry)], bundle: true, write: false, platform: "browser",
  target: "es2023", format: "iife",
});
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const url = "http://127.0.0.1:34731/";
  const external = [];
  await page.route("**/*", route => {
    if (route.request().url() === url)
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Local sessions</title>" });
    external.push(route.request().resourceType());
    return route.abort();
  });
  await page.goto(url);
  const check = async (name, calls, local = "indexeddb") => {
    await page.reload();
    await page.addScriptTag({ content: result.outputFiles[0].text });
    const data = await page.evaluate(([scope, store]) => globalThis.runLocal(scope, store), [name, local]);
    assert.deepEqual(data, { reply: "public-" + name, calls, discoveries: calls });
  };
  await check("reader", 1);
  await check("reader", 0);
  await check("other", 1);
  await check("reader", 1, "memory");
  await check("reader", 1, "memory");
  assert.deepEqual(external, []);
  console.log("Verified private namespaces, delivery replay after reload and fresh memory without external requests.");
} finally {
  await browser.close();
}
