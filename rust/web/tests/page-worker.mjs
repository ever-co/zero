/** §10, spec 058 FR-015. A real Node writer against the Rust host's open SQLite file. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openPublicPage } from "../../../packages/runtime/dist/web/page.js";
import { createSqlitePageStore } from "../../../packages/runtime/dist/web/sqlite-page.js";
import { compileDocumentRoutes } from "../../../packages/runtime/dist/web/routes.js";

const [filename, mode] = process.argv.slice(2);
const store = await createSqlitePageStore(filename);
const source = {
  resolve: compileDocumentRoutes([{ pattern: "/", access: "public" }]).resolve,
  async exportStaticFiles() {
    // Exit during regeneration, after reading the prior revision. No cleanup or commit.
    if (mode === "interrupt") process.exit(25);
    return { "index.html": "<b>東京</b>", "index.json": '"東京"', "index.md": "# 東京" };
  },
};
try {
  const page = await openPublicPage(source, {
    application: "library", tenant: "blue", release: "r1", path: "/",
  }, store);
  if (mode === "withdraw") {
    const artifact = JSON.parse(readFileSync(new URL(
      "../../../packages/runtime/test/web/rendered-artifact-v1.json", import.meta.url), "utf8"));
    const formats = artifact.routeAudiences["/"];
    for (const [type, body] of [
      ["html", artifact.tier0Routes[0].html],
      ["json", artifact.surfaces[formats.json].body],
      ["markdown", artifact.surfaces[formats.markdown].body],
    ]) {
      const file = new Request("https://library.test" + page.file(2, type));
      assert.equal(await (await page.serve(file, "public")).text(), body);
    }
    assert.deepEqual(await page.withdraw(), { status: "committed", revision: 3 });
  } else {
    assert.deepEqual(await page.refresh(), { status: "committed", revision: 1 });
  }
} finally {
  store.close();
}
