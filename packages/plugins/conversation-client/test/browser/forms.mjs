/** 058 FR-009. Use both actual HTTP applications in desktop and mobile Chromium. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";
import { listen } from "../../../../../examples/portable-app/src/server.ts";

const origin = process.argv[2];
assert.match(origin, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
const guide = await listen();
const browser = await chromium.launch({ headless: true });
async function pageFor(enabled, reader) {
  const page = await browser.newPage({
    javaScriptEnabled: enabled,
    viewport: enabled ? { width: 1180, height: 900 } : { width: 390, height: 844 },
  });
  page.setDefaultTimeout(7500);
  await page.route("**/*", route => {
    const request = route.request();
    if (new URL(request.url()).origin !== (reader ? origin : guide.origin)) return route.abort();
    return reader
      ? route.continue({ headers: { ...request.headers(), authorization: "Bearer " + reader } })
      : route.continue();
  });
  return page;
}

async function submit(page, label) {
  const button = page.getByRole("button", { name: label, exact: true });
  await button.focus();
  const [response] = await Promise.all([
    page.waitForResponse(item => item.request().method() === "POST"),
    page.waitForEvent("framenavigated", frame => frame === page.mainFrame()),
    page.keyboard.press("Enter"),
  ]);
  assert.equal(response.status(), 303);
  assert.match(response.headers()["cache-control"], /private, no-store/);
  await page.waitForLoadState("domcontentloaded");
}

async function inspect(page, name, enabled) {
  assert.equal(await page.locator("body").evaluate(node => node.scrollWidth <= window.innerWidth), true);
  assert.equal(await page.locator("mark").count(), 0);
  if (process.env.FORM_PREVIEWS) {
    await page.screenshot({ path: join(process.env.FORM_PREVIEWS, name + (enabled ? "-desktop" : "-mobile") + ".png") });
  }
}

async function notes(page, text) {
  const field = page.locator('input[name="file"]');
  await field.focus();
  assert.ok(await field.evaluate(node => node === document.activeElement));
  await field.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
}

async function trail(enabled) {
  const page = await pageFor(enabled);
  await page.goto(guide.origin + "/");
  await page.getByRole("link", { name: "Ask the guide" }).first().click();
  await submit(page, "Start as a guest");
  const question = "Which walk is shorter? <mark>test</mark>";
  await page.getByRole("textbox", { name: "Ask the guide" }).fill(question);
  await submit(page, "Send question");
  await page.getByText(question, { exact: false }).waitFor();
  await page.reload();
  assert.equal(await page.locator("ol li").count(), 1);
  await inspect(page, "trail", enabled);
  await page.getByRole("textbox").fill("Which walk has a bird hide?");
  await notes(page, "Willow walk has a <mark>bird hide</mark> beside the weir.");
  await submit(page, "Send question");
  const latest = page.locator("ol li").last();
  assert.match(await latest.innerText(), /From your notes · Willow walk has a <mark>bird hide<\/mark>/);
  assert.equal(await page.locator("mark").count(), 0);
  await page.getByRole("textbox").fill("Which walk has a bird hide?");
  await submit(page, "Send question");
  assert.doesNotMatch(await latest.innerText(), /beside the weir/);
  assert.doesNotMatch(await (await page.goto(guide.origin + "/")).text(), /beside the weir|type="file"/);
  await page.goto(guide.origin + "/app");
  await submit(page, "Sign out");
  assert.equal((await page.goto(guide.origin + "/app")).status(), 403);
  await page.close();
}

async function library(enabled) {
  const page = await pageFor(enabled, process.env.TEST_READER);
  await page.goto(origin + "/questions");
  const question = "Review first: When does the garden close? <mark>" + (enabled ? "one" : "two") + "</mark>";
  const editor = page.getByRole("textbox", { name: "Ask the library" });
  await editor.fill(question);
  await notes(page, "The garden closes after the <mark>Cedar Gate</mark> reading.");
  await submit(page, "Ask a question");
  await page.getByText("Submit this question to the reading desk?").waitFor();
  await page.reload();
  await submit(page, "Approve");
  await page.getByText(question, { exact: true }).waitFor();
  await page.reload();
  const item = page.getByRole("listitem").filter({ hasText: question });
  assert.equal(await item.count(), 1);
  assert.match(await item.innerText(), /The garden closes after the <mark>Cedar Gate<\/mark> reading/);
  await inspect(page, "library", enabled);
  const other = await pageFor(enabled, process.env.TEST_OTHER);
  await other.goto(origin + "/questions");
  assert.equal(await other.getByRole("listitem").count(), 0);
  await other.close();
  assert.doesNotMatch(await (await page.goto(origin + "/")).text(), /Cedar Gate|type="file"/);
  await page.goto(origin + "/questions");
  await editor.fill("When does the garden close?");
  await submit(page, "Ask a question");
  assert.match(await page.getByRole("listitem").first().innerText(), /The garden closes at sunset/);
  await editor.fill("Review first: Which room?");
  await submit(page, "Ask a question");
  await submit(page, "Decline");
  await page.getByRole("listitem").first().getByText("Question cancelled.", { exact: true }).waitFor();
  await page.close();
}

try {
  assert.ok(process.env.TEST_READER && process.env.TEST_OTHER);
  for (const enabled of [false, true]) {
    await trail(enabled);
    await library(enabled);
    console.log("Both private forms passed with JavaScript " + (enabled ? "enabled." : "disabled."));
  }
} finally {
  await browser.close();
  await guide.close();
}
