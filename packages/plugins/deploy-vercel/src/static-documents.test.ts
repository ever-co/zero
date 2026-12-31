/** 058 FR-007. Verify staging on disk without publishing. */
import { mkdtempDisposableSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { stageStaticDocuments } from "./static-documents.js";

const paths = ["/", "/articles/press_1-a"];
const files = Object.fromEntries(["", "articles/press_1-a/"].flatMap(prefix => [
  [prefix + "index.html", "<p>Library — 本</p>"],
  [prefix + "index.json", '{"title":"本"}'],
  [prefix + "index.md", "# Library — 本\n"],
]));

it("preflights the entire selection before writing and refuses existing output", async () => {
  using parent = mkdtempDisposableSync(join(tmpdir(), "zero-stage-"));
  const target = join(parent.path, "public");
  await expect(stageStaticDocuments(files, ["/", "/../app"], target)).rejects.toThrow();
  await expect(stageStaticDocuments({ ...files, "desk/index.html": "private" }, paths, target)).rejects.toThrow();
  await expect(stageStaticDocuments(files, ["/", "/desk"], target)).rejects.toThrow();
  expect(existsSync(target)).toBe(false);
  await expect(stageStaticDocuments(files, paths, parent.path)).rejects.toThrow();
});

it("stages explicit media types, static routes and no functions", async () => {
  using parent = mkdtempDisposableSync(join(tmpdir(), "zero-output-"));
  const root = await stageStaticDocuments(files, paths, join(parent.path, "site"));
  const config = JSON.parse(readFileSync(join(root, "config.json"), "utf8"));
  expect(config.version).toBe(3);
  expect(config.routes).toEqual([
    { src: "^/$", dest: "/index.html", continue: false },
    { src: "^/articles/press_1-a$", dest: "/articles/press_1-a/index.html", continue: false },
  ]);
  expect(config.overrides["index.json"].contentType).toBe("application/json; charset=utf-8");
  expect(config.overrides["articles/press_1-a/index.md"].contentType).toBe("text/markdown; charset=utf-8");
  for (const [path, content] of Object.entries(files)) {
    expect(readFileSync(join(root, "static", path), "utf8")).toBe(content);
  }
  expect(existsSync(join(root, "functions"))).toBe(false);
});

it("checks discovery against the approved paths before staging the three public indexes", async () => {
  using parent = mkdtempDisposableSync(join(tmpdir(), "zero-discovery-"));
  const target = join(parent.path, "public");
  const { settings, files: expected } = JSON.parse(readFileSync(
    new URL("../../../runtime/test/web/discovery-v1.json", import.meta.url), "utf8",
  ));
  const discovery = { ...settings, pages: [{ ...settings.pages[0], path: "/desk" }] };
  await expect(stageStaticDocuments(files, paths, target, { discovery })).rejects.toThrow();
  expect(existsSync(target)).toBe(false);
  const root = await stageStaticDocuments(files, paths, target, { discovery: settings });
  for (const [path, body] of Object.entries(expected)) {
    expect(readFileSync(join(root, "static", path), "utf8")).toBe(body);
  }
  const config = JSON.parse(readFileSync(join(root, "config.json"), "utf8"));
  expect(config.overrides["sitemap.xml"].contentType).toBe("application/xml; charset=utf-8");
  expect(config.overrides["llms.txt"].contentType).toBe("text/plain; charset=utf-8");
});
