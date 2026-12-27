/**
 * @ever-zero/deploy-vercel — branch-coverage tests for the framework-owned revalidation receiver decision
 * (`src/revalidate-receiver.ts`).
 *
 * `revalidate-function.test.ts` exercises `handleRevalidateRequest` only with `Uint8Array` bodies
 * (the `bytes(...)` helper). The internal `parseRevalidateAction` it delegates to also accepts a raw
 * STRING body and an already-parsed object, and defensively coerces non-string-array `tags`/`paths`
 * and a non-string `dataVersion`. Those branches were uncovered. These tests drive the REAL exported
 * `handleRevalidateRequest` with those body shapes — a malformed body must be treated as an empty
 * purge (→ 400), never a throw (defensive, NFR-007); a precise body of ANY accepted shape lands a 200.
 */

import { describe, expect, it } from "vitest";

import {
  handleRevalidateRequest,
  REVALIDATE_TOKEN_HEADER,
} from "./revalidate-receiver.js";

const TOKEN = "vercel-bypass-secret-7";
const auth = { [REVALIDATE_TOKEN_HEADER]: TOKEN } as const;

describe("handleRevalidateRequest — accepts a raw STRING body (not only bytes)", () => {
  it("200 on a precise JSON STRING body (the string parse branch)", () => {
    const body = JSON.stringify({ kind: "revalidate", tags: ["data:x"], paths: ["/x"], dataVersion: "v1" });
    const d = handleRevalidateRequest(auth, body, { expectedToken: TOKEN });
    expect(d.status).toBe(200);
    expect(d.body).toEqual({ revalidated: true, count: 2 });
    expect(d.action).toMatchObject({ tags: ["data:x"], paths: ["/x"], dataVersion: "v1" });
  });

  it("400 on a malformed JSON STRING body (never throws — defensive, NFR-007)", () => {
    const d = handleRevalidateRequest(auth, "{not valid json,,", { expectedToken: TOKEN });
    expect(d.status).toBe(400);
    expect(d.body).toEqual({ error: "empty-revalidate" });
  });
});

describe("handleRevalidateRequest — accepts an already-parsed object body + coerces odd shapes", () => {
  it("200 on a pre-parsed object body (the non-bytes/non-string passthrough)", () => {
    const d = handleRevalidateRequest(
      auth,
      { kind: "revalidate", tags: ["data:a"], paths: [], dataVersion: "9" },
      { expectedToken: TOKEN },
    );
    expect(d.status).toBe(200);
    expect(d.body).toEqual({ revalidated: true, count: 1 });
  });

  it("filters non-string entries out of `tags`/`paths` (only string keys survive)", () => {
    const d = handleRevalidateRequest(
      auth,
      { kind: "revalidate", tags: ["data:ok", 5, null, "data:ok2"], paths: ["/p", {}], dataVersion: "v" },
      { expectedToken: TOKEN },
    );
    expect(d.status).toBe(200);
    // 2 valid string tags + 1 valid string path = count 3.
    expect(d.body).toEqual({ revalidated: true, count: 3 });
    expect(d.action).toMatchObject({ tags: ["data:ok", "data:ok2"], paths: ["/p"] });
  });

  it("400 when `tags`/`paths` are present but NOT arrays (coerced to empty → blanket purge)", () => {
    const d = handleRevalidateRequest(
      auth,
      { kind: "revalidate", tags: "data:not-an-array", paths: 123, dataVersion: "v" },
      { expectedToken: TOKEN },
    );
    expect(d.status).toBe(400);
    expect(d.body).toEqual({ error: "empty-revalidate" });
  });

  it("400 on a non-object body (number/null are not usable actions)", () => {
    expect(handleRevalidateRequest(auth, 42, { expectedToken: TOKEN }).status).toBe(400);
    expect(handleRevalidateRequest(auth, null, { expectedToken: TOKEN }).status).toBe(400);
  });

  it("tolerates a missing/non-string dataVersion (defaults to empty; precision still drives 200)", () => {
    const d = handleRevalidateRequest(
      auth,
      { kind: "revalidate", tags: ["data:a"], paths: ["/a"], dataVersion: 999 },
      { expectedToken: TOKEN },
    );
    expect(d.status).toBe(200);
    expect(d.action?.dataVersion).toBe("");
  });
});
