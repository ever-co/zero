/**
 * Stage 1 · Ingress (§7 step 1).
 *
 * Drives the REAL `ingress()` pipeline stage (pipeline/ingress.ts, ~59% stmt / 33% branch) through
 * both the happy path AND its fail-closed error branches that prior suites never exercised:
 *  - a parsed Request surfaces url/path/headers + the HTTP method on `ctx.parsed` (additive);
 *  - a missing / empty / non-string URL fails CLOSED with a TYPED `ingress-failed` RuntimeError
 *    carrying log-safe `details.url` (rather than the opaque TypeError the URL ctor would throw);
 *  - a malformed URL string is caught and re-wrapped as `ingress-failed` (the catch branch),
 *    preserving the original as `cause`.
 *
 * The stage is pure (no I/O) — we assemble a minimal PipelineContext and assert the typed outcome.
 */

import { describe, it, expect } from "vitest";
import { ingress } from "../src/pipeline/ingress.js";
import { RuntimeError, isRuntimeError } from "../src/index.js";
import type { PipelineContext } from "../src/pipeline/context.js";

function ctxFor(raw: Request): PipelineContext {
  // Only `raw` is read by ingress; the rest of the context accumulates downstream.
  return { raw } as PipelineContext;
}

describe("ingress — parse the raw request into URL/path/headers/method (§7 step 1)", () => {
  it("parses a well-formed request and surfaces url/path/headers + method on ctx.parsed", async () => {
    const req = new Request("https://site.local/jobs?team=robotics", {
      method: "GET",
      headers: { "user-agent": "vitest", accept: "text/html" },
    });
    const out = await ingress(ctxFor(req));
    expect(out.parsed).toBeDefined();
    expect(out.parsed!.path).toBe("/jobs");
    expect(out.parsed!.url.searchParams.get("team")).toBe("robotics");
    expect(out.parsed!.method).toBe("GET");
    expect(out.parsed!.headers.get("user-agent")).toBe("vitest");
  });

  it("preserves the original context (additive) — only `parsed` is set", async () => {
    const req = new Request("https://site.local/about");
    const out = await ingress(ctxFor(req));
    expect(out.raw).toBe(req); // the raw request is threaded through unchanged
    expect(out.parsed!.path).toBe("/about");
  });

  it("a POST request surfaces its method for downstream classification", async () => {
    const req = new Request("https://site.local/api/list-jobs", { method: "POST" });
    const out = await ingress(ctxFor(req));
    expect(out.parsed!.method).toBe("POST");
  });

  it("fails CLOSED with a TYPED ingress-failed when the request carries no URL (empty string)", async () => {
    // A raw object whose `url` is an empty string — bypasses the Request ctor (which would reject it).
    const ctx = { raw: { url: "", headers: new Headers(), method: "GET" } } as unknown as PipelineContext;
    await expect(ingress(ctx)).rejects.toSatisfy((err: unknown) => {
      expect(isRuntimeError(err)).toBe(true);
      const re = err as RuntimeError;
      expect(re.code).toBe("ingress-failed");
      expect(re.stage).toBe("ingress");
      // The failing input is attached as log-safe details (the empty string is reported as-is).
      expect(re.details).toEqual({ url: "" });
      return true;
    });
  });

  it("fails CLOSED when `raw.url` is undefined — details.url is normalised to null", async () => {
    const ctx = { raw: { headers: new Headers() } } as unknown as PipelineContext;
    await expect(ingress(ctx)).rejects.toSatisfy((err: unknown) => {
      const re = err as RuntimeError;
      expect(re.code).toBe("ingress-failed");
      expect(re.details).toEqual({ url: null });
      return true;
    });
  });

  it("fails CLOSED when `raw.url` is a non-string value", async () => {
    const ctx = { raw: { url: 12345, headers: new Headers() } } as unknown as PipelineContext;
    await expect(ingress(ctx)).rejects.toSatisfy((err: unknown) => {
      const re = err as RuntimeError;
      expect(re.code).toBe("ingress-failed");
      return true;
    });
  });

  it("re-wraps a malformed URL string as ingress-failed (the catch branch), preserving the cause", async () => {
    // A non-empty, non-parseable URL: the `new URL(...)` ctor throws a TypeError, which the catch
    // converts to a typed `ingress-failed` (asRuntimeError) rather than leaking the opaque TypeError.
    const ctx = { raw: { url: "::::not a url::::", headers: new Headers() } } as unknown as PipelineContext;
    await expect(ingress(ctx)).rejects.toSatisfy((err: unknown) => {
      expect(isRuntimeError(err)).toBe(true);
      const re = err as RuntimeError;
      expect(re.code).toBe("ingress-failed");
      expect(re.stage).toBe("ingress");
      // The original TypeError is preserved as `cause` for diagnosis.
      expect(re.cause).toBeInstanceOf(Error);
      return true;
    });
  });

  it("an already-typed RuntimeError passes through the catch unchanged (asRuntimeError identity)", async () => {
    // raw.url empty triggers the explicit RuntimeError throw INSIDE the try; the catch must return it
    // unchanged (not re-wrap), keeping the original details from the raise site.
    const ctx = { raw: { url: "", headers: new Headers() } } as unknown as PipelineContext;
    const err = await ingress(ctx).then(
      () => undefined,
      (e) => e as RuntimeError,
    );
    expect(err).toBeInstanceOf(RuntimeError);
    // The explicit throw set details.url = "" — identity pass-through means it survives.
    expect(err!.details).toEqual({ url: "" });
  });
});
