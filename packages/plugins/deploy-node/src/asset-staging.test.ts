/** 058 T016. Real build tree under a disposable test parent. */
import { existsSync, mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { stageStaticDocuments } from "./static-documents.js";
import { compileAssets } from "@ever-zero/runtime";

const assets = [
  { id: "cover", type: "image/png", bytes: Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1), width: 800, height: 400 },
  { id: "body", type: "font/woff2", bytes: Uint8Array.of(119, 79, 70, 50, 2) },
] as const;

const pages = { "index.html": "<p>Public</p>", "index.json": "{}", "index.md": "Public" };

it("stages public bytes with the same digest addresses and rejects invalid input before writing", async () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), "zero-assets-"));
  const target = join(tmp.path, "public");
  await expect(stageStaticDocuments(pages, ["/"], target, { assets: [assets[0], assets[0]] })).rejects.toThrow();
  expect(existsSync(target)).toBe(false);
  const catalog = await compileAssets(assets);
  const dir = await stageStaticDocuments(pages, ["/"], target, { assets });
  for (const asset of assets) {
    const path = catalog.address(asset.id).url.slice(1);
    expect([...readFileSync(join(dir, path))]).toEqual([...asset.bytes]);
  }
});
