import { expect, it } from "vitest";
import { cloudflareImages } from "./images.js";
import { compileAssets } from "@ever-zero/runtime";

const assets = [
  { id: "cover", type: "image/png", bytes: Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1), width: 800, height: 400 },
  { id: "body", type: "font/woff2", bytes: Uint8Array.of(119, 79, 70, 50, 2) },
] as const;

it("transforms registered local images only at selected widths", async () => {
  const catalog = await compileAssets(assets);
  const provider = cloudflareImages({ widths: [320, 640], quality: 75 });
  expect(catalog.image("cover", "", provider)).toContain(
    "/cdn-cgi/image/width=320,quality=75,format=auto" + catalog.address("cover").url + " 320w");
  expect(() => provider.url(catalog.address("body"), 320)).toThrow();
  expect(() => provider.url(catalog.address("cover"), 128)).toThrow();
  expect(() => cloudflareImages({ widths: [320, 320], quality: 80 })).toThrow();
});
