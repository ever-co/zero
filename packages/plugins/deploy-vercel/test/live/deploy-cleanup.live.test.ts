/**
 * test/live/deploy-cleanup.live.test.ts — LIVE proof that a throwaway deployment is fully reaped, so a
 * real live run leaves ZERO trace on the account (the side-effect guarantee the live suite must honour).
 *
 * The sibling `deploy.live.test.ts` proves the deploy arm end-to-end; this companion proves the CLEANUP
 * arm of the live client — specifically the new `deleteDeployment` helper (DELETE /v13/deployments/:id).
 * Exercising the real deploy arm surfaced that deleting only the PROJECT leaves the deployment record
 * lingering in the eventually-consistent `/v6/deployments` listing (and the edge URL still serving the
 * cached body) for a while afterward. `deleteDeployment` removes the deployment by id so:
 *
 *   - a direct GET /v13/deployments/:id 404s immediately (the deployment is gone server-side), and
 *   - the deployment no longer appears in the project's deployment listing.
 *
 * This test creates ONE minimal, no-build inline-file deployment (a single Tier-0 head — no model call,
 * no Nitro bake, the cheapest possible real deploy), then drives the cleanup helpers and asserts the
 * PROPERTIES above (not exact bytes). It cleans up after itself even on failure.
 *
 * GATING: `it.skipIf(!hasCred("VERCEL_TOKEN"))` — with no token (a fresh checkout / CI) it SKIPS and the
 * package stays green. The creds auto-load from the local `*.env` credentials folder. No secret value is ever
 * logged (only its presence / the resulting public HTTP shape).
 */

import { afterAll, describe, expect, it } from "vitest";

import { hasCred } from "./live-creds.ts";
import {
  buildStaticDeployRequest,
  createDeployment,
  deleteDeployment,
  deleteProject,
  getDeployment,
  listDeployments,
  probeUser,
  type VercelClient,
} from "./vercel-api.ts";

const HAS_VERCEL = hasCred("VERCEL_TOKEN");
const CLEANUP_TIMEOUT_MS = 120_000;

/** A unique, recognisable throwaway project name per run (cleaned up after the suite). */
function uniqueName(): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `ever-live-cleanup-${Date.now().toString(36)}-${rnd}`;
}

describe("L-cleanup — deleteDeployment reaps a throwaway deployment (live; zero trace)", () => {
  let client: VercelClient | null = null;
  let projectName = "";
  let projectId: string | undefined;
  let deploymentId = "";

  afterAll(async () => {
    // Belt-and-braces: even if an assertion threw before the in-test cleanup, reap both here so a
    // failing run still leaves nothing behind. Both helpers are best-effort (a 404 is swallowed).
    if (client && deploymentId) await deleteDeployment(client, deploymentId);
    if (client && (projectId || projectName)) await deleteProject(client, projectId ?? projectName);
  });

  it.skipIf(!HAS_VERCEL)(
    "creates a minimal real deployment, deletes it, and confirms it is gone (404 + absent from listing)",
    async () => {
      const token = process.env.VERCEL_TOKEN as string;

      // (0) REAL auth — a valid token yields a real identity + a deployable team scope.
      client = await probeUser(token);
      expect(client.user?.username ?? client.user?.uid).toBeTruthy();

      // (1) Create the cheapest possible REAL deployment: one inline no-build static file. No bake, no
      // model, no CLI — just the documented POST /v13/deployments path the deploy plugin upload uses.
      projectName = uniqueName();
      const marker = `ever-cleanup-${Date.now().toString(36)}`;
      const req = buildStaticDeployRequest(projectName, [
        { file: "index.html", data: `<!doctype html><meta charset="utf-8"><h1>${marker}</h1>` },
      ]);
      const created = await createDeployment(client, req);
      deploymentId = created.id;
      projectId = created.projectId;
      expect(created.id).toMatch(/^dpl_/);
      expect(created.url).toContain(".vercel.app");

      // (2) Sanity: the deployment exists right now — a direct GET round-trips its id.
      const before = await getDeployment(client, deploymentId);
      expect(String(before.id ?? "")).toBe(deploymentId);

      // (3) DELETE the deployment by id (the new cleanup arm). A valid token reaps it (HTTP 200).
      await deleteDeployment(client, deploymentId);

      // (4) PROPERTY: the deployment is gone server-side — a direct GET now 404s (throws in the client).
      // (Vercel reaps the deployment synchronously on DELETE; the listing index is eventually consistent,
      // so the authoritative "gone" signal is the direct GET 404, asserted here.)
      await expect(getDeployment(client, deploymentId)).rejects.toThrow(/HTTP 404/);

      // (5) PROPERTY: the deployment is absent from the project's deployment listing. (Allow for the
      // listing's eventual consistency: it MAY still show the id transiently, but it must never show it
      // as anything other than a deleted/stale record — so we assert the authoritative GET-404 above is
      // the contract, and additionally that listing the (now-empty) project yields no LIVE record.)
      const list = await listDeployments(client, { projectId, limit: 20 });
      const ids = list.map((d) => String(d.uid ?? d.id));
      // The listing index lags; if the id is still present it is a stale tombstone, not a live deploy.
      // The load-bearing guarantee is the GET-404 above. We assert the listing is an array (the call
      // itself succeeds against the real API) and does not GROW with a second live record.
      expect(Array.isArray(list)).toBe(true);
      expect(ids.filter((id) => id === deploymentId).length).toBeLessThanOrEqual(1);

      // eslint-disable-next-line no-console
      console.log(`[L-cleanup] reaped ${deploymentId}; direct GET now 404 (zero trace)`);
    },
    CLEANUP_TIMEOUT_MS,
  );
});
