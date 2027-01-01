/** §10, spec 058 FR-013–016. Shared vectors + publication under contention. */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  compileDocumentRoutes, createMemoryPageStore, createSqlitePageStore, openPublicPage,
  pageTag, type PageStore, type PublicPageSource,
} from "../../src/index.js";

const address = { application: "library", tenant: "blue", release: "r1", path: "/" };
const tag = "ezp1-818a922c40529fa3a851362d8c77c6c48138747f7ca57a180dbf0cec058da34b";
const request = (path = "/") => new Request("https://site.test" + path);
const files = (label: string) => ({
  "index.html": "<b>" + label + "</b>", "index.json": JSON.stringify(label), "index.md": "# " + label,
});
const source: PublicPageSource = {
  resolve: compileDocumentRoutes([{ pattern: "/", access: "public" }, { pattern: "/private", access: "private" }]).resolve,
  async exportStaticFiles() { return files("東京"); },
};
interface Case {
  name: string;
  headers?: Record<string, string>;
  media?: string;
  path?: string;
  file?: string;
  revision?: number;
  isolated?: boolean;
  method?: string;
}
const cases: Case[] = JSON.parse(readFileSync(new URL("./pages-v1.json", import.meta.url), "utf8"));

it.each(cases)("admits $name according to the host policy", async row => {
  const store = createMemoryPageStore();
  const read = vi.spyOn(store, "read");
  const edge = { headers: (key: string) => ({ "cache-tag": key }), purge: vi.fn(async () => {}) };
  const page = await openPublicPage(source, address, store, edge);
  expect(page.tag).toBe(tag);
  expect(await page.refresh()).toEqual({ status: "committed", revision: 1 });
  expect(edge.purge).toHaveBeenCalledWith(tag);
  read.mockClear();
  const path = row.file ? `/_ever/pages/${tag}/${row.revision ?? 1}/index.${row.file}` : row.path ?? "/";
  const req = new Request("https://site.test" + path, { method: row.method ?? "GET", headers: row.headers ?? {} });
  const reply = await page.serve(req, row.isolated ? "isolated" : "public");
  if (!row.media) {
    expect(reply).toBeUndefined();
    if (!row.file || row.isolated || row.headers) expect(read).not.toHaveBeenCalled();
    return;
  }
  expect(reply?.headers.get("content-type")).toBe(row.media + "; charset=utf-8");
  expect(reply?.headers.get("cache-control")).toBe(row.file ? "no-cache" : "private, no-store");
  expect(reply?.headers.get("cache-tag")).toBe(row.file ? tag : null);
  const ext = row.media === "application/json" ? "json" : row.media === "text/html" ? "html" : "md";
  expect(await reply?.text()).toBe(row.method === "HEAD" ? "" : files("東京")[`index.${ext}`]);
});

it("isolates tenant, application and release and validates portable paths", async () => {
  const store = createMemoryPageStore();
  const page = await openPublicPage(source, address, store);
  await page.refresh();
  for (const change of [{ application: "other" }, { tenant: "red" }, { release: "r2" }]) {
    const other = await openPublicPage(source, { ...address, ...change }, store);
    expect(other.tag).not.toEqual(page.tag);
    expect(await other.serve(request(), "public")).toBeUndefined();
  }
  for (const change of [{ application: "a\nb" }, { tenant: "" }, { release: "x".repeat(65) }, { path: "/con" }]) {
    await expect(pageTag({ ...address, ...change })).rejects.toThrow("address");
  }
  const read = vi.spyOn(store, "read");
  const privatePage = await openPublicPage(source, { ...address, path: "/private" }, store);
  await expect(privatePage.refresh()).rejects.toThrow("public");
  expect(await privatePage.serve(request("/private"), "public")).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
});

async function exchange(a: PageStore, b: PageStore) {
  const page = await openPublicPage(source, address, a);
  const other = await openPublicPage(source, address, b);
  const pause = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const late = await openPublicPage({ ...source, async exportStaticFiles() {
    started.resolve();
    await pause.promise;
    return files("late");
  } }, address, a);
  const pending = late.refresh();
  await started.promise;
  expect(await other.withdraw()).toEqual({ status: "committed", revision: 1 });
  pause.resolve();
  expect((await pending).status).toBe("conflict");
  expect(await page.serve(request(), "public")).toBeUndefined();
  expect(await page.refresh()).toEqual({ status: "committed", revision: 2 });
  for (const exportStaticFiles of [
    async () => { throw new Error("interrupted"); },
    async () => ({ "index.html": "partial" }),
    async () => files("é".repeat(800_000)),
  ]) {
    const failed = await openPublicPage({ ...source, exportStaticFiles }, address, b);
    await expect(failed.refresh()).rejects.toThrow();
    expect(await (await other.serve(request(), "public"))?.text()).toBe(files("東京")["index.html"]);
  }
  const outcomes = await Promise.all([page.refresh(), other.refresh()]);
  expect(outcomes.map(result => result.status).sort()).toEqual(["committed", "conflict"]);
  expect(await other.serve(request(page.file(2, "html")), "public")).toBeUndefined();
  expect(await (await page.serve(request(page.file(3, "json")), "public"))?.text()).toBe(files("東京")["index.json"]);
  expect(await other.withdraw()).toEqual({ status: "committed", revision: 4 });
  expect(await page.serve(request(), "public")).toBeUndefined();
}

it("fences stale publishers in memory", async () => {
  const store = createMemoryPageStore();
  await exchange(store, store);
});

it("fences independent workers and retains withdrawal after restart", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "pages-")), "shared.sqlite");
  const a = await createSqlitePageStore(path);
  const b = await createSqlitePageStore(path);
  try { await exchange(a, b); } finally { a.close(); b.close(); }
  const c = await createSqlitePageStore(path);
  try { expect(await c.read(tag)).toEqual({ revision: 4, content: null }); } finally { c.close(); }
});

it("retries just the purge when a provider fails after commit", async () => {
  const store = createMemoryPageStore();
  const purge = vi.fn(async () => {}).mockRejectedValueOnce(new Error("provider"));
  const page = await openPublicPage(source, address, store, { headers: () => ({}), purge });
  expect(await page.refresh()).toEqual({ status: "purge-pending", revision: 1 });
  await page.retryPurge();
  expect(purge).toHaveBeenCalledTimes(2);
  expect((await store.read(tag)).revision).toBe(1);
});
