/**
 * @ever-zero/client · U3 (Phase B) — json data is inert, branded Untrusted, never executed (P6).
 *
 * Feature: 040-client-sdk (T013). The json-audience payload is delivered as inert `Untrusted<>` data:
 *  - the SDK NEVER calls `unwrap` on it (it never clears the policy gate on the consumer's behalf);
 *  - the SDK executes NOTHING from it (no eval/Function, no embed) — the LOAD-BEARING INVARIANT;
 *  - the brand survives the boundary so the consumer is forced to clear the gate before trusting it.
 * (FR-004/FR-011, NFR-002/NFR-004, P5/P6.)
 *
 * Creds-free / offline-deterministic: in-process transport over the fake deployment. The fake's plan
 * payload carries a schema whose `validate` is a spy — if the SDK ever validated/unwrapped/executed
 * the untrusted body, the spy would observe a call. It MUST NOT.
 */

import { describe, it, expect, vi } from "vitest";
import { createEverClient } from "@ever-zero/client";
import { isOutputPayload, isUntrusted } from "@ever-zero/core";
import { createFakeDeployment, createInProcessTransport } from "./fakes/fake-deployment.js";

describe("json data is inert Untrusted (FR-011, NFR-004, P6)", () => {
  it("delivers the json payload as a structurally-valid, inert Output the SDK does not execute", async () => {
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      transport: createInProcessTransport(createFakeDeployment()),
    });
    const res = await client.fetch({ path: "/careers" }, { audience: "json" });
    // Inert + structured: a plan + schema, never executed markup/prose.
    expect(isOutputPayload(res.data)).toBe(true);
    // The brand is a compile-time marker; the runtime guard is a pure assert (it never unwrapped).
    expect(isUntrusted(res.data)).toBe(true);
  });

  it("never invokes the payload's schema.validate (it does not clear the gate for the consumer)", async () => {
    const deployment = createFakeDeployment();
    const validateSpy = vi.fn(() => ({ value: null }));
    // Wrap the deployment so the json projection carries a spying schema validator.
    const spyingTransport = createInProcessTransport(deployment);
    const client = createEverClient({
      baseUrl: "http://localhost:3000",
      transport: {
        async request(req) {
          const res = await spyingTransport.request(req);
          if (req.audience === "json" && res.body && typeof res.body === "object") {
            const body = res.body as { schema?: { ["~standard"]?: { validate?: unknown } } };
            if (body.schema?.["~standard"]) {
              body.schema["~standard"].validate = validateSpy;
            }
          }
          return res;
        },
        open(req) {
          return spyingTransport.open(req);
        },
      },
    });
    await client.fetch({ path: "/careers" }, { audience: "json" });
    // The SDK marked the data Untrusted; it did NOT validate/unwrap/execute it.
    expect(validateSpy).not.toHaveBeenCalled();
  });
});
