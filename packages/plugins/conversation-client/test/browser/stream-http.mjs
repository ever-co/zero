/** 058 FR-023. One browser and wire contract for the Node and Rust HTTP adapters. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { writeNodeResponse } from "../../../../runtime/dist/node.js";
import { fileURLToPath } from "node:url";
import handle from "./stream-app.mjs";

const fixture = file => JSON.parse(readFileSync(new URL("../../../../runtime/test/web/" + file + ".json", import.meta.url), "utf8"));
const { navigation, section, html, failure } = fixture("progressive-v1");
const guide = "/articles/%C3%A9";
const server = createServer((input, output) => {
  writeNodeResponse(output, signal => handle(input, signal)).catch(error => {
    console.error(error);
    output.destroy();
  });
});

async function verify(browser, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const get = (path, init) => fetch(origin + path, { redirect: "manual", signal: AbortSignal.timeout(10000), ...init });
  async function counts(expectedReads, expectedDrops = 0) {
    for (let i = 0; ; i++) {
      const state = await get("/articles/watch", { method: "HEAD" });
      const current = [state.headers.get("x-test-reads"), state.headers.get("x-test-drops")];
      const expected = [String(expectedReads), String(expectedDrops)];
      if (i === 100 || current.every((n, k) => n === expected[k])) return assert.deepEqual(current, expected);
      await delay(20);
    }
  }
  const bytes = [];
  for (const [path, status, method = "GET", accept = "text/html"] of [
    ["/", 200, "HEAD"], ["/old", 307], ["/workspace/blue", 403], ["/missing", 404],
    ["/broken", 500], ["/workspace/blue", 405, "POST"], ["/", 200, "GET", "application/json"],
    ["/", 200, "GET", "text/markdown"],
  ]) {
    const response = await get(path, { method, headers: { accept } });
    assert.equal(response.status, status, path);
    if (status === 307) assert.equal(response.headers.get("location"), guide);
    const body = await response.text();
    assert.ok(!body.includes(section.heading));
    if (method === "HEAD") assert.equal(body, "");
    if (accept !== "text/html") bytes.push(body);
  }
  await counts(0);
  let expected = 0;
  for (const width of [390, 1180]) {
    const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width, height: 600 } });
    page.setDefaultTimeout(7500);
    const result = await page.goto(origin + "/", { waitUntil: "commit" });
    assert.equal(result.headers()["cache-control"], "private, no-store");
    await page.locator("article").waitFor();
    assert.match(await page.locator("article").textContent(), /Résumé/);
    await page.getByRole("navigation", { name: navigation.label }).waitFor();
    assert.equal(await page.locator("nav [aria-current]").textContent(), "Reading room");
    assert.equal(await page.locator("section,script").count(), 0);
    await counts(++expected);
    assert.equal((await get(guide, { method: "HEAD" })).status, 200);
    await page.waitForLoadState("load");
    assert.equal(await page.locator("body > section p").textContent(), section.paragraphs[0]);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator("a:focus").textContent(), "Café guide");
    await Promise.all([page.waitForURL(origin + guide), page.keyboard.press("Enter")]);
    assert.equal(await page.locator("nav [aria-current]").textContent(), "Café guide");
    await page.close();
    await counts(++expected);
  }
  for (const [path, ending] of [[guide, html], ["/articles/failure", failure]]) {
    const response = await get(path);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.ok(body.endsWith(ending + "</body></html>"));
    assert.ok(!body.includes("private diagnostic"));
    bytes.push(body);
  }
  const partial = await get("/articles/drop");
  const reader = partial.body.getReader();
  assert.equal((await reader.read()).done, false);
  await counts(expected + 3);
  await reader.cancel();
  await counts(expected + 3, 1);
  return bytes;
}

server.listen(0, "127.0.0.1");
await once(server, "listening");
let browser, deployment;
try {
  browser = await chromium.launch({ headless: true });
  const expected = await verify(browser, "http://127.0.0.1:" + server.address().port);
  console.log("Node passed script-free navigation, progressive HTTP delivery and disconnect checks.");
  if (process.argv[2] === "--packaged") {
    const { bakeNitroBundle, startLocalNitroServer } = await import("../../../deploy-node/dist/index.js");
    const artifact = {
      tier0Routes: [], runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
      dataVersion: "article-v1", trafficVersion: "traffic-v1", builtFromRepoOnly: true,
    };
    const bundle = await bakeNitroBundle(artifact, {
      nodeApplication: fileURLToPath(new URL("./stream-app.mjs", import.meta.url)),
    });
    deployment = await startLocalNitroServer(bundle.runtimeBundleRef);
    assert.deepEqual(await verify(browser, deployment.url), expected);
    const failed = await fetch(deployment.url + "/before-headers");
    assert.equal(failed.status, 500);
    assert.equal(failed.headers.get("cache-control"), "private, no-store");
    assert.equal(await failed.text(), "Application unavailable");
    console.log("The packaged Node deployment matched the same browser and wire contract.");
  } else if (process.argv[2]) {
    assert.deepEqual(await verify(browser, process.argv[2]), expected);
    console.log("Rust passed the same checks and matched HTML, late failure, JSON and Markdown bytes.");
  }
} finally {
  await deployment?.close();
  await browser?.close();
  server.close();
  server.closeAllConnections();
}
