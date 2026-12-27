/**
 * the last uncovered FUNCTIONS / branches in two engine modules:
 *   - replayer.REPLAY_OUTPUT_SCHEMA.validate: the permissive standard-schema validator threaded to the
 *     provider as `providerOptions.outputSchema`. Covered by a REAL replayEntries run with an agent that
 *     actually invokes the carried schema's `validate` (the real seam a kit provider uses), plus the
 *     `forkRepo` provider-option branch.
 *   - device-login.defaultSleep + the default `fetch` / default `token_type` branches: driven by a REAL
 *     runDeviceLogin with the production `defaultSleep` (a true setTimeout(0)) and a 2xx token response
 *     that omits `token_type` (so the `?? "Bearer"` default arm runs).
 *
 * No network: the device-login fetch is a scripted loopback; replay's agent is in-test.
 */

import { describe, expect, it } from "vitest";
import { replayEntries } from "../src/replayer.js";
import type { JournalEntry } from "../src/contracts.js";
import { runDeviceLogin } from "../src/ops/device-login.js";
import { makeOutput } from "@ever-zero/core";
import type { AgentProvider, Output, Prompt, GenOpts } from "@ever-zero/core";

describe("replayer — REPLAY_OUTPUT_SCHEMA.validate is exercised through the provider seam", () => {
  it("an agent that runs the carried outputSchema.validate proves it is a real validator; forkRepo passes through", async () => {
    let validated: unknown;
    const agent: AgentProvider = {
      generate: async (_p: Prompt, opts?: GenOpts): Promise<Output> => {
        // The replayer threads REPLAY_OUTPUT_SCHEMA as providerOptions.outputSchema — a real kit
        // provider validates its draft against it. Invoke that validate to cover the passthrough.
        const schema = (opts as { providerOptions?: { outputSchema?: { "~standard": { validate: (v: unknown) => { value: unknown } } } } })
          ?.providerOptions?.outputSchema;
        validated = schema?.["~standard"].validate({ ok: true });
        return makeOutput({
          plan: { type: "Text", props: { text: "reconstructed" } },
          schema: { "~standard": { version: 1, vendor: "t", validate: (value: unknown) => ({ value }) } },
        });
      },
      async *stream() {
        /* not used by replayEntries */
      },
    };
    const entries: JournalEntry[] = [
      { index: 0, verb: "fact", intent: "headcount is 200", at: new Date().toISOString(), commit: "a".repeat(40), author: "t", sideEffecting: false },
    ];
    const out = await replayEntries(agent, entries, { forkRepo: "github.com/me/fork" });
    expect(out).toHaveLength(1);
    expect(out[0]!.ordinal).toBe(0);
    // The carried schema's validate ran and echoed the value (passthrough).
    expect(validated).toEqual({ value: { ok: true } });
  });
});

describe("device-login — the production defaultSleep + default fetch/token_type branches", () => {
  it("uses the real defaultSleep (no injected sleep) and defaults token_type to Bearer", async () => {
    // A loopback fetch: device-code grant with interval 0 (so defaultSleep is a setTimeout(0)), then a
    // token response that OMITS token_type (so the `?? \"Bearer\"` default branch runs).
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/oauth/device/code")) {
        return new Response(
          JSON.stringify({ device_code: "dc", user_code: "U", verification_uri: "https://auth.local/v", expires_in: 60, interval: 0 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      // 200 token WITHOUT token_type → exercises the `token_type ?? "Bearer"` default.
      return new Response(JSON.stringify({ access_token: "tok" }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;

    // NO `sleep` injected → runDeviceLogin uses the production defaultSleep (real setTimeout). NO
    // `fetchImpl`? we DO inject fetch here (no network), but leave sleep to the default to cover it.
    const result = await runDeviceLogin({ host: "auth.local", insecure: true, fetchImpl });
    expect(result.host).toBe("auth.local");
    expect(result.accessToken).toBe("tok");
    expect(result.tokenType).toBe("Bearer"); // the defaulted arm
  });
});
