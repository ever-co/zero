/** §15.3, spec 058 FR-016. Exercise the installed SDK against a request bridge. */
import { expect, it, vi } from "vitest";
import { createVercelPageEdge } from "./page-edge.js";

const tag = "ezp1-" + "0".repeat(64);

it("uses the SDK to remove exactly one scoped tag and rejects absent purge support", async () => {
  const edge = createVercelPageEdge(120);
  expect(edge.headers(tag)).toEqual({
    "Vercel-Cache-Tag": tag,
    "Vercel-CDN-Cache-Control": "public, max-age=120",
  });
  const symbol = Symbol.for("@vercel/request-context");
  const original = Object.getOwnPropertyDescriptor(globalThis, symbol);
  const remove = vi.fn(async () => {});
  try {
    Object.defineProperty(globalThis, symbol, { configurable: true, value: { get: () => ({}) } });
    await expect(edge.purge(tag)).rejects.toThrow("unavailable");
    Object.defineProperty(globalThis, symbol, { configurable: true,
      value: { get: () => ({ purge: { dangerouslyDeleteByTag: remove } }) } });
    await edge.purge(tag);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove.mock.calls[0]?.at(0)).toEqual(tag);
    await expect(edge.purge(tag + ",foreign")).rejects.toThrow("tag");
    remove.mockRejectedValueOnce(new Error("details"));
    await expect(edge.purge(tag)).rejects.toThrow(/^Page purge failed$/);
    expect(remove).toHaveBeenCalledTimes(2);
  } finally {
    if (original) Object.defineProperty(globalThis, symbol, original);
    else Reflect.deleteProperty(globalThis, symbol);
  }
  expect(() => createVercelPageEdge(0)).toThrow("lifetime");
});
