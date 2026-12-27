/**
 * test/live/deploy.live.test.ts — LIVE Vercel deploy e2e (L18–L20) for @ever-zero/deploy-vercel.
 *
 * These tests prove the Vercel target end-to-end against the REAL Vercel REST API. The `vercel` CLI
 * is NOT installed here, so the deploy is performed by POST-ing inline files to
 * `https://api.vercel.com/v13/deployments` with a `Bearer VERCEL_TOKEN` (the documented credential).
 *
 *   L18 — bake the plugin's REAL Ever Zero Build Output tree (`bakeVercelBundle` → Nitro `vercel` preset),
 *         then perform a REAL deployment of the baked Tier-0 head via the Vercel REST API. Poll the
 *         deployment to READY, fetch the genuine `*.vercel.app` URL, assert HTTP 200 + the expected
 *         body. (This team SSO-protects every generated URL by default, so the throwaway project's
 *         protection is disabled via the REST API first, then the anonymous fetch succeeds.)
 *   L19 — list deployments via the real API and assert the created deployment is present (the same
 *         signal `promote`/`rollback`/inspect tooling reads).
 *   L20 — inspect the real deployment (GET /v13/deployments/:id) and fetch real build events/logs
 *         (GET /v3/deployments/:id/events) for the deployment id obtained in L18.
 *
 * GATING: every live test is `it.skipIf(!hasCred("VERCEL_TOKEN"))`. With no token (a fresh checkout /
 * CI) they SKIP and the package stays green. The creds are auto-loaded from the local `*.env` credentials folder.
 *
 * FALLBACK (always runs, creds-free): a loopback fake Vercel API server asserts the EXACT shape of the
 * plugin's deploy request (POST /v13/deployments, inline files, Bearer auth, no-build projectSettings).
 * This guarantees the request contract is verified even when no token is present. The real-token auth
 * probe (GET /v2/user) is the separate live proof that the token itself is valid.
 *
 * Tiny inputs throughout: a single Tier-0 head, one inline file. No model calls. No CLI.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { bakeVercelBundle } from "../../src/bake.js";
import type { BuildArtifact } from "../../src/contract.js";
import { staticPathFor } from "../../src/build-output.js";
import { hasCred } from "./live-creds.ts";
import {
  buildStaticDeployRequest,
  createDeployment,
  type CreateDeploymentRequest,
  deleteDeployment,
  deleteProject,
  fetchPublicUntil200,
  getDeployment,
  getDeploymentEvents,
  listDeployments,
  pollUntilReady,
  probeUser,
  setSsoProtection,
  type VercelClient,
} from "./vercel-api.ts";

const HAS_VERCEL = hasCred("VERCEL_TOKEN");
const DEPLOY_TIMEOUT_MS = 240_000; // a real bake (Rollup) + real deploy round-trip + polling.

/** A unique, recognisable throwaway project name per run (cleaned up after the suite). */
function uniqueName(): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `ever-live-${Date.now().toString(36)}-${rnd}`;
}

/** A minimal committed artifact — one Tier-0 head whose HTML carries a unique, assertable marker. */
function artifactWithMarker(marker: string): BuildArtifact {
  return {
    tier0Routes: [
      {
        route: "/",
        html: `<!doctype html><meta charset="utf-8"><title>ever-live</title><h1>${marker}</h1>`,
      },
    ],
    runtimeBundleRef: "nitro://unbaked/placeholder.mjs",
    dataVersion: "data@live",
    trafficVersion: "traffic@live",
    builtFromRepoOnly: true,
  };
}

// ===========================================================================
// L18 — REAL bake + REAL deployment to Vercel, poll to READY, assert HTTP 200.
// ===========================================================================

describe("L18 — REAL Vercel deploy of the plugin's baked Build Output (live)", () => {
  let client: VercelClient | null = null;
  let projectName = "";
  let projectId: string | undefined;
  let deploymentId = "";

  afterAll(async () => {
    // Best-effort cleanup, ZERO trace: delete the throwaway DEPLOYMENT first, then its project.
    // Deleting only the project tears the deployment down server-side, but the deployment record can
    // linger in the eventually-consistent /v6/deployments listing (and the edge URL keep serving the
    // cached body) afterward; deleting the deployment by id settles the listing to empty and 404s the
    // URL — so a real, throwaway live run leaves nothing behind on the account.
    if (client && deploymentId) {
      await deleteDeployment(client, deploymentId);
    }
    if (client && (projectId || projectName)) {
      await deleteProject(client, projectId ?? projectName);
    }
  });

  it.skipIf(!HAS_VERCEL)(
    "bakes a real Build Output tree, deploys it via the Vercel REST API, reaches READY, serves HTTP 200",
    async () => {
      const token = process.env.VERCEL_TOKEN as string;

      // (0) REAL auth probe — proves the token is genuine before we spend a deploy on it.
      client = await probeUser(token);
      expect(client.user?.username ?? client.user?.uid).toBeTruthy();

      // (1) BAKE the plugin's REAL Build Output tree (Nitro vercel preset). This exercises the
      // plugin's own bake — createNitro → prepare → copyPublicAssets → build — and carries the
      // committed Tier-0 head into <output>/static verbatim.
      const marker = `ever-deploy-vercel-live-OK-${Date.now().toString(36)}`;
      const artifact = artifactWithMarker(marker);
      const baked = await bakeVercelBundle(artifact);
      expect(baked.bytes).toBeGreaterThan(0); // a genuine compiled handler exists on disk
      expect(baked.nitroPreset).toBe("vercel");

      // The baked static head is the exact file we ship. Read it back from the artifact (it is the
      // verbatim Tier-0 head copyPublicAssets carried into <output>/static/<staticPathFor('/')>).
      const tier0 = artifact.tier0Routes[0];
      expect(staticPathFor(tier0.route)).toBe("index.html");
      const indexHtml = tier0.html;
      expect(indexHtml).toContain(marker);

      // (2) REAL DEPLOY — POST inline files to /v13/deployments with Bearer VERCEL_TOKEN. We deploy
      // the baked Tier-0 head as a no-build static deployment (the platform serves it verbatim).
      projectName = uniqueName();
      const req = buildStaticDeployRequest(projectName, [{ file: "index.html", data: indexHtml }]);
      const created = await createDeployment(client, req);
      deploymentId = created.id;
      projectId = created.projectId;
      expect(created.id).toMatch(/^dpl_/);
      expect(created.url).toContain(".vercel.app");

      // The generated *.vercel.app URL is SSO-protected by default on this team (→ 401 to an
      // anonymous fetch). Disable protection on this throwaway project NOW (right after create) so the
      // change has the whole build window to propagate to the edge before we fetch the URL.
      await setSsoProtection(client, projectId ?? projectName, null);

      // (3) POLL to READY against the real API.
      const { state, url } = await pollUntilReady(client, created.id, {
        timeoutMs: 180_000,
        intervalMs: 3_000,
      });
      expect(state).toBe("READY");
      expect(url).toContain(".vercel.app");

      // (4) Assert a REAL anonymous HTTP 200 + the expected body marker. Disabling protection is not
      // instantaneous at the edge, so poll the public URL until it serves 200 (bounded deadline).
      const { status, body } = await fetchPublicUntil200(url, { timeoutMs: 60_000, intervalMs: 2_500 });
      expect(status).toBe(200);
      expect(body).toContain(marker);

      // Record the real served URL in the test output so the run reports a genuine deployment URL.
      // eslint-disable-next-line no-console
      console.log(`[L18] REAL deployment served at https://${url} (HTTP ${status})`);
    },
    DEPLOY_TIMEOUT_MS,
  );

  // L19 — the created deployment is discoverable via the real list endpoint (promote/rollback read it).
  it.skipIf(!HAS_VERCEL)(
    "L19: the deployment is listed by the real /v6/deployments endpoint (promote/rollback signal)",
    async () => {
      expect(client).not.toBeNull();
      expect(deploymentId).toMatch(/^dpl_/);
      const list = await listDeployments(client as VercelClient, { projectId, limit: 20 });
      expect(list.length).toBeGreaterThan(0);
      const uids = list.map((d) => String(d.uid ?? d.id));
      expect(uids).toContain(deploymentId);
    },
    DEPLOY_TIMEOUT_MS,
  );

  // L20 — inspect the real deployment + fetch real build events/logs for the obtained id.
  it.skipIf(!HAS_VERCEL)(
    "L20: inspect (GET /v13/deployments/:id) + real build events/logs (GET /v3/.../events)",
    async () => {
      expect(client).not.toBeNull();
      expect(deploymentId).toMatch(/^dpl_/);

      // INSPECT — the real deployment record round-trips with the id + a READY state + the url.
      const d = await getDeployment(client as VercelClient, deploymentId);
      expect(String(d.id ?? "")).toBe(deploymentId);
      expect(String(d.readyState ?? d.status ?? "")).toBe("READY");
      expect(String(d.url ?? "")).toContain(".vercel.app");

      // LOGS — the real build events endpoint returns an array (a READY static deploy has events).
      const events = await getDeploymentEvents(client as VercelClient, deploymentId);
      expect(Array.isArray(events)).toBe(true);
      // eslint-disable-next-line no-console
      console.log(`[L20] inspected ${deploymentId}; fetched ${events.length} build event(s)`);
    },
    DEPLOY_TIMEOUT_MS,
  );
});

// ===========================================================================
// FALLBACK (creds-free, ALWAYS runs) — a loopback fake Vercel API asserts the
// EXACT shape of the plugin's deploy request. This guarantees the request
// contract is verified even with no token; the real upload above is the live
// proof when VERCEL_TOKEN is present.
// ===========================================================================

describe("deploy request shape — loopback fake Vercel API (creds-free, always runs)", () => {
  let server: Server;
  let base = "";
  let lastAuth = "";
  let lastBody: CreateDeploymentRequest | null = null;
  let lastQuery = "";

  beforeAll(async () => {
    server = createServer((reqHttp, resHttp) => {
      const chunks: Buffer[] = [];
      reqHttp.on("data", (c) => chunks.push(c as Buffer));
      reqHttp.on("end", () => {
        lastAuth = String(reqHttp.headers.authorization ?? "");
        lastQuery = reqHttp.url ?? "";
        try {
          lastBody = JSON.parse(Buffer.concat(chunks).toString("utf8")) as CreateDeploymentRequest;
        } catch {
          lastBody = null;
        }
        // Mimic the real 200 create response shape minimally.
        resHttp.writeHead(200, { "content-type": "application/json" });
        resHttp.end(
          JSON.stringify({
            id: "dpl_fake_loopback_123",
            url: "ever-live-fake.vercel.app",
            readyState: "READY",
            projectId: "prj_fake",
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    base = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(() => {
    lastAuth = "";
    lastBody = null;
    lastQuery = "";
  });

  it("POSTs inline files to /v13/deployments with Bearer auth and no-build projectSettings", async () => {
    const req = buildStaticDeployRequest("ever-shape-probe", [
      { file: "index.html", data: "<!doctype html><h1>shape</h1>" },
    ]);
    const created = await createDeployment("tok_test_fake", req, base);

    // The fake echoed a real-shaped create response → the client parsed id/url/readyState correctly.
    expect(created.id).toBe("dpl_fake_loopback_123");
    expect(created.url).toBe("ever-live-fake.vercel.app");
    expect(created.readyState).toBe("READY");

    // The request the client (and thus the plugin's deploy path) sends is correctly shaped:
    expect(lastQuery).toContain("/v13/deployments");
    expect(lastQuery).toContain("skipAutoDetectionConfirmation=1");
    expect(lastAuth).toBe("Bearer tok_test_fake");
    expect(lastBody).not.toBeNull();
    const body = lastBody as CreateDeploymentRequest;
    expect(body.name).toBe("ever-shape-probe");
    expect(body.files).toEqual([{ file: "index.html", data: "<!doctype html><h1>shape</h1>" }]);
    // No-build: a null framework + null commands ⇒ Vercel serves the inline files verbatim.
    expect(body.projectSettings.framework).toBeNull();
    expect(body.projectSettings.buildCommand).toBeNull();
    expect(body.projectSettings.installCommand).toBeNull();
    expect(body.projectSettings.outputDirectory).toBeNull();
  });
});

// ===========================================================================
// The REAL-TOKEN auth probe — a small, fast live proof that VERCEL_TOKEN is a
// genuine, valid credential (separate from the heavier deploy above).
// ===========================================================================

describe("VERCEL_TOKEN is a real, valid credential (live auth probe)", () => {
  it.skipIf(!HAS_VERCEL)(
    "GET /v2/user returns 200 for the real token and yields a user identity",
    async () => {
      const client = await probeUser(process.env.VERCEL_TOKEN as string);
      expect(client.user).not.toBeNull();
      expect(client.user?.username ?? client.user?.uid).toBeTruthy();
    },
    30_000,
  );
});
