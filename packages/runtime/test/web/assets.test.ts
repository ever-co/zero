/** 058 T015. Signature-only byte fixtures, shared with rust/web/tests/assets.rs. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { compileAssets, createDocumentApplication, type PublicAsset } from "../../src/index.js";
import { makeFakeGrounding, makeProviders } from "../fakes.js";

const fixture: {
  inputs: (Omit<PublicAsset, "bytes"> & { bytes: number[] })[];
  urls: string[]; alt: string; image: string; font: string;
  cases: { method: string; validator: string | null; credentials: boolean; status: number; cache: boolean }[];
} = JSON.parse(readFileSync(new URL("./assets-v1.json", import.meta.url), "utf8"));
const media = () => fixture.inputs.map(f => ({ ...f, bytes: Uint8Array.from(f.bytes) }));
const origin = "https://library.invalid";

it("matches both hosts on content addresses, conditional requests and cache boundaries", async () => {
  const sources = media();
  const pending = compileAssets(sources);
  sources[0]!.bytes.fill(0);
  const assets = await pending;
  expect(sources.map(f => assets.address(f.id).url)).toEqual(fixture.urls);
  assets.files()[0]!.bytes.fill(0);
  const onRetrieve = vi.fn();
  const app = createDocumentApplication(makeProviders({ grounding: makeFakeGrounding({ onRetrieve }) }), {
    routes: [{ pattern: "/", access: "public", layouts: [] }], assets,
  });
  const image = assets.address("cover");
  for (const test of fixture.cases) {
    const headers = new Headers();
    if (test.credentials) headers.set("Cookie", "test=1");
    if (test.validator) headers.set("If-None-Match", test.validator);
    const res = await app.handle(new Request(origin + image.url, { method: test.method, headers }));
    expect(res.status).toBe(test.status);
    expect(res.headers.get("cache-control")).toBe(test.cache ? "public, max-age=31536000, immutable" : "private, no-store");
    if (test.status !== 405) expect(res.headers.get("etag")).toBe(image.etag);
    if (test.status === 200) expect(res.headers.get("content-length")).toBe("9");
    if (test.method === "GET" && test.status === 200) {
      expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(fixture.inputs[0]!.bytes);
    } else expect(res.body).toBeNull();
  }
  for (const path of [image.url + "?v=1", image.url + ".png", "/_zero/assets/missing"]) {
    expect((await app.handle(new Request(origin + path))).status).toBe(404);
  }
  expect(assets.serve(new Request(origin + "/"))).toBeUndefined();
  expect(onRetrieve).not.toHaveBeenCalled();
});

it("renders responsive alternatives and a font hint from a reviewed catalog", async () => {
  const assets = await compileAssets(media());
  expect(assets.image("cover", fixture.alt, ["small"])).toBe(fixture.image);
  expect(assets.preloadFont("body")).toBe(fixture.font);
  expect(() => assets.image("cover", "", ["small", "small"])).toThrow();
  expect(() => assets.image("body", "")).toThrow();
  expect(() => assets.preloadFont("cover")).toThrow();
  expect(() => assets.image("cover", "", { widths: [300], url: () => "//elsewhere" })).toThrow();
  const mismatch = media();
  mismatch[1]!.height = 200;
  const other = await compileAssets(mismatch);
  expect(() => other.image("cover", "", ["small"])).toThrow();
});

it("rejects ambiguous inputs, oversized files and inconsistent signatures before publication", async () => {
  const item = media()[0]!;
  for (const id of ["../path", "", "UPPER", "a".repeat(65)]) {
    await expect(compileAssets([{ ...item, id }])).rejects.toThrow();
  }
  await expect(compileAssets([item, item])).rejects.toThrow();
  await expect(compileAssets([{ ...item, width: 0 }])).rejects.toThrow();
  await expect(compileAssets([{ ...item, type: "image/jpeg" }])).rejects.toThrow();
  await expect(compileAssets([{ ...item, bytes: new Uint8Array(8388609) }])).rejects.toThrow();
  const changed = media();
  changed[0]!.bytes[8] = 2;
  expect((await compileAssets(changed)).address(item.id).url).not.toBe(fixture.urls[0]);
});
