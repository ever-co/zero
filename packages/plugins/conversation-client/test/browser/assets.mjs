/** 058 T015. Exercise real browser decoding at two widths with all requests served in-process. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { compileAssets } from "../../../../runtime/dist/web/assets.js";

const browser = await chromium.launch({ headless: true });
try {
  const builder = await browser.newPage();
  const inputs = [];
  for (const [id, width] of [["wide", 800], ["narrow", 320]]) {
    const data = await builder.evaluate(width => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = width / 2;
      return canvas.toDataURL("image/png").split(",")[1];
    }, width);
    inputs.push({ id, bytes: Buffer.from(data, "base64"), type: "image/png", width, height: width / 2 });
  }
  await builder.close();
  const font = readFileSync(new URL(import.meta.resolve("geist/fonts/geist-sans/Geist-Regular.woff2")));
  const assets = await compileAssets([...inputs, { id: "body", bytes: font, type: "font/woff2" }]);
  const origin = "http://127.0.0.1:34731";
  const fontPath = assets.address("body").url;
  const html = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
    assets.preloadFont("body") + '<style>@font-face{font-family:Reading;src:url(' + fontPath +
    ') format("woff2")}body{font-family:Reading;margin:0}img{max-width:100%;height:auto}</style>' +
    '<p>Library</p>' + assets.image("wide", "Preview", ["narrow"]);
  for (const width of [320, 1000]) {
    const page = await browser.newPage({ viewport: { width, height: 720 }, deviceScaleFactor: 1 });
    const requests = [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
      requests.push(url.pathname);
      const response = assets.serve(new Request(url));
      if (!response) return route.abort();
      return route.fulfill({
        status: response.status, headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    await page.goto(origin);
    // A native lazy image can still be waiting for its first layout after the load event.
    await page.waitForFunction(() => document.querySelector("img")?.naturalWidth > 0, undefined, { timeout: 10_000 });
    const chosen = await page.evaluate(async () => {
      const image = document.querySelector("img");
      await image.decode();
      const fonts = await document.fonts.load("16px Reading");
      return { src: image.currentSrc, width: image.offsetWidth, loaded: fonts[0]?.status };
    });
    const imagePath = assets.address(width === 320 ? "narrow" : "wide").url;
    assert.deepEqual(chosen, { src: origin + imagePath, width: Math.min(width, 800), loaded: "loaded" });
    assert.deepEqual(requests.sort(), [imagePath, fontPath].sort());
    await page.close();
  }
  console.log("Chromium selected one responsive source and reused one WOFF2 preload at both widths.");
} finally {
  await browser.close();
}
