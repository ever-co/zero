/**
 * Ever One parity R73/R101 — the hosted `0 ui` Ever One runs: `EVER_UI_TOKEN` (≥ 32 chars) is the
 * gate, and the `x-ever-project` / `x-ever-viewer` port narrows every request to exactly ONE project
 * — never all projects — denying a missing, blank, repeated or malformed identity.
 */

import { describe, expect, it } from "vitest";

import { WeakUiTokenError, everOneAuthorizationPort, everOneUiHosting } from "../src/index.js";

const TOKEN = "a".repeat(48);
const VIEWER = "01JD5Z7X9K2M3N4P5Q6R7S8T9V";
const req = (headers: Record<string, string | undefined>) => ({ url: "/_ever/api/v1/pages", headers });

describe("everOneAuthorizationPort", () => {
  const port = everOneAuthorizationPort();

  it("maps the two headers to exactly that project (+ the viewer for audit)", async () => {
    expect(await port.authorize(req({ "x-ever-project": "acme-careers", "x-ever-viewer": VIEWER }))).toEqual({
      projectIds: ["acme-careers"],
      pageIds: ["projects", "project", "single-project"], // project pages only — never the workspace-wide ones
      viewer: VIEWER,
    });
  });

  it("denies a missing, blank, repeated or malformed identity (never all-projects)", async () => {
    const bad: Array<Record<string, string | undefined>> = [
      {},
      { "x-ever-project": "acme-careers" },
      { "x-ever-viewer": VIEWER },
      { "x-ever-project": " ", "x-ever-viewer": VIEWER },
      { "x-ever-project": "acme-careers, other", "x-ever-viewer": VIEWER },
      { "x-ever-project": "../etc", "x-ever-viewer": VIEWER },
      { "x-ever-project": "*", "x-ever-viewer": VIEWER },
      { "x-ever-project": "acme-careers", "x-ever-viewer": "octocat" },
    ];
    for (const h of bad) expect(await port.authorize(req(h)), JSON.stringify(h)).toBeNull();
  });

  it("with a pinned project, a request for another project is denied", async () => {
    const pinned = everOneAuthorizationPort({ project: "acme-careers" });
    expect(await pinned.authorize(req({ "x-ever-project": "acme-blog", "x-ever-viewer": VIEWER }))).toBeNull();
    expect(await pinned.authorize(req({ "x-ever-project": "acme-careers", "x-ever-viewer": VIEWER }))).not.toBeNull();
  });
});

describe("everOneUiHosting", () => {
  it("is the local dashboard (undefined) without EVER_UI_TOKEN", () => {
    expect(everOneUiHosting({})).toBeUndefined();
    expect(everOneUiHosting({ EVER_UI_TOKEN: "  " })).toBeUndefined();
  });

  it("returns the token, the port and PORT; pins EVER_PROJECT", async () => {
    const h = everOneUiHosting({ EVER_UI_TOKEN: TOKEN, PORT: "3000", EVER_PROJECT: "acme-careers" })!;
    expect(h.token).toBe(TOKEN);
    expect(h.port).toBe(3000);
    expect(await h.authorizationPort.authorize(req({ "x-ever-project": "acme-blog", "x-ever-viewer": VIEWER }))).toBeNull();
  });

  it("refuses a weak or non-URL-safe token (never an ungated dashboard)", () => {
    expect(() => everOneUiHosting({ EVER_UI_TOKEN: "short" })).toThrow(WeakUiTokenError);
    expect(() => everOneUiHosting({ EVER_UI_TOKEN: "a".repeat(40) + "+/=" })).toThrow(WeakUiTokenError);
  });

  it("ignores an unusable PORT", () => {
    expect(everOneUiHosting({ EVER_UI_TOKEN: TOKEN, PORT: "nope" })!.port).toBeUndefined();
  });
});
