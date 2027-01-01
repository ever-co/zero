/** 058 T014. Ordinary links and a delayed server section with browser scripts disabled. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { chromium } from "playwright";
import { compileDocumentRoutes } from "../../../../runtime/src/web/routes.ts";
import { siteHandler } from "../../../../runtime/src/web/site.ts";

const fixture = file => JSON.parse(readFileSync(new URL("../../../../runtime/test/web/" + file + ".json", import.meta.url), "utf8"));
const { site } = fixture("site-v1");
const { routes } = fixture("rendered-v1");
const { navigation, section } = fixture("progressive-v1");
const table = compileDocumentRoutes(routes);
const fragment = async () => new Response(
  '<main><h1>Reading room</h1><p>The field guides are on the second floor. Ask at the desk for the key to the map case.</p></main>',
  { headers: { "content-type":"text/html" } },
);
const plain = siteHandler(site, table, routes, fragment);
const enhanced = siteHandler({ ...site, navigation }, table, routes, fragment);
let release;
const server = createServer(async (req, res) => {
  try {
    const request = new Request("http://127.0.0.1" + req.url);
    const url = new URL(request.url);
    if (table.resolve(url.pathname).status !== 200) { res.writeHead(404).end(); return; }
    let sent = false;
    const response = url.search === "?plain" ? await plain(request) : await enhanced(request, async signal => {
      if (sent) return;
      sent = true;
      if (url.pathname === "/") {
        await new Promise(resolve => {
          release = resolve;
          signal.addEventListener("abort", resolve, {once:true});
        });
      }
      return section;
    });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    await pipeline(Readable.fromWeb(response.body), res);
  } catch { res.destroy(); }
});
server.listen(0, "127.0.0.1");
await once(server,"listening");
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({headless:true});
try {
  for (const width of [390,1180]) {
    const page = await browser.newPage({javaScriptEnabled:false,viewport:{width,height:600}});
    page.setDefaultTimeout(7500);
    const preview = async phase => {
      if (!process.argv.includes("--previews")) return;
      await page.screenshot({path:"test/browser/previews/sections-" + width + "-" + phase + ".png"});
    };
    await page.goto(origin+"/?plain");
    await preview("before");
    const result = await page.goto(origin+"/", {waitUntil:"commit"});
    assert.equal(result.headers()["cache-control"],"private, no-store");
    await page.getByRole("heading",{name:"Reading room"}).waitFor();
    assert.equal(await page.locator("section").count(),0);
    await page.getByRole("navigation",{name:navigation.label}).waitFor();
    assert.equal(await page.locator("nav [aria-current]").textContent(),"Reading room");
    release();
    await page.waitForLoadState("load");
    assert.equal(await page.locator("section p").textContent(),section.paragraphs[0]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await preview("after");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator("a:focus").textContent(),"Café guide");
    await Promise.all([page.waitForURL(origin+"/articles/%C3%A9"),page.keyboard.press("Enter")]);
    assert.equal(await page.locator("nav [aria-current]").textContent(),"Café guide");
    await page.close();
  }
  console.log("Both script-free viewports read the article before the section and followed the current link.");
} finally {
  release?.();
  await browser.close();
  server.closeAllConnections();
  server.close();
}
