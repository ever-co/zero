/**
 * LIVE Cloudflare Workers deploy — the CF twin of deploy-vercel's live suite:
 *
 *   1. A minimal ES-module Worker is uploaded through the REAL Cloudflare API (multipart
 *      metadata+module PUT), its workers.dev route is enabled, the LIVE URL is polled until it
 *      serves our body over the public internet, and the script is deleted (cleanup).
 *   2. The package's OWN real Nitro `cloudflare-module` bake (`bakeWorkerArtifact`) is uploaded —
 *      Cloudflare VALIDATES the module on PUT, so a 2xx is the platform accepting our genuine
 *      baked artifact — then deleted.
 *
 * GATING: `describe.skipIf(!hasCred("CLOUDFLARE_ACCOUNT_TOKEN","CLOUDFLARE_ACCOUNT_ID"))` — with no
 * creds the suite skips clean; with a local `cloudflare.env` present it runs LIVE. The
 * account token (not the zone-scoped CLOUDFLARE_API_TOKEN) carries Workers Scripts:Edit.
 * Script names carry a per-run uuid; afterAll deletes whatever this run created.
 */

import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { bakeWorkerArtifact } from "./bake-worker.js";
import type { BuildArtifact } from "./contract.js";
import { hasCred, loadCreds } from "./live-creds.js";

loadCreds();
const LIVE = hasCred("CLOUDFLARE_ACCOUNT_TOKEN", "CLOUDFLARE_ACCOUNT_ID");
const LONG = 120_000;

const api = "https://api.cloudflare.com/client/v4";
const acc = () => process.env.CLOUDFLARE_ACCOUNT_ID as string;
const auth = () => ({ Authorization: `Bearer ${process.env.CLOUDFLARE_ACCOUNT_TOKEN}` });

const run = randomUUID().slice(0, 8);
const created: string[] = [];

/** Upload one ES-module Worker (multipart metadata + main module [+ extra chunks]). */
async function putWorker(
  name: string,
  mainSource: string,
  extra: Array<{ name: string; source: string }> = [],
): Promise<Response> {
  const form = new FormData();
  form.set(
    "metadata",
    new Blob(
      [JSON.stringify({ main_module: "index.mjs", compatibility_date: "2025-06-01" })],
      { type: "application/json" },
    ),
  );
  form.set("index.mjs", new File([mainSource], "index.mjs", { type: "application/javascript+module" }));
  for (const part of extra) {
    form.set(part.name, new File([part.source], part.name, { type: "application/javascript+module" }));
  }
  created.push(name);
  return fetch(`${api}/accounts/${acc()}/workers/scripts/${name}`, {
    method: "PUT",
    headers: auth(),
    body: form,
  });
}

afterAll(async () => {
  for (const name of created) {
    await fetch(`${api}/accounts/${acc()}/workers/scripts/${name}?force=true`, {
      method: "DELETE",
      headers: auth(),
    }).catch(() => {});
  }
}, LONG);

describe.skipIf(!LIVE)("LIVE Cloudflare Workers deploy (real API, real workers.dev serve)", () => {
  it(
    "uploads a Worker, enables workers.dev, SERVES it live over the internet, then deletes it",
    async () => {
      const name = `ever-live-e2e-${run}`;
      const body = `ever-live-cf-ok-${run}`;

      // 1. REAL upload (Cloudflare validates the module server-side).
      const put = await putWorker(
        name,
        `export default { fetch() { return new Response("${body}"); } };`,
      );
      expect(put.status).toBeLessThan(300);

      // 2. Enable its workers.dev route on the account subdomain.
      const sub = await fetch(`${api}/accounts/${acc()}/workers/scripts/${name}/subdomain`, {
        method: "POST",
        headers: { ...auth(), "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true, previews_enabled: false }),
      });
      expect(sub.status).toBeLessThan(300);
      const subdomainRes = await fetch(`${api}/accounts/${acc()}/workers/subdomain`, {
        headers: auth(),
      });
      const subdomain = ((await subdomainRes.json()) as { result?: { subdomain?: string } }).result
        ?.subdomain;
      expect(subdomain).toBeTruthy();

      // 3. Poll the LIVE url until the deployment propagates (typically a few seconds).
      const url = `https://${name}.${subdomain}.workers.dev/`;
      let served = "";
      for (let i = 0; i < 24 && !served.includes(body); i++) {
        await new Promise((r) => setTimeout(r, 2500));
        try {
          const res = await fetch(url);
          if (res.ok) {
            served = await res.text();
          }
        } catch {
          /* propagation — retry */
        }
      }
      expect(served).toContain(body); // the Worker is LIVE on the public internet
    },
    LONG,
  );

  it(
    "Cloudflare ACCEPTS the package's REAL Nitro cloudflare-module bake on upload",
    async () => {
      const artifact: BuildArtifact = {
        tier0Routes: [{ route: "/", html: "<!doctype html><title>ever live</title>" }],
        runtimeBundleRef: "nitro://.output/server/index.mjs",
        dataVersion: `data@${run}`,
        trafficVersion: `traffic@${run}`,
        builtFromRepoOnly: true,
      };
      // The REAL multi-second Nitro bake (same pipeline the EMIT step runs).
      const baked = await bakeWorkerArtifact(artifact, { logLevel: 0 });
      expect(baked.bytes).toBeGreaterThan(0);
      const main = await readFile(baked.workerBundleRef, "utf8");

      // The bake is a SPLIT module bundle (index.mjs imports chunks/*) — upload the WHOLE server
      // tree; Cloudflare resolves module imports by the multipart part names (relative paths).
      const extra: Array<{ name: string; source: string }> = [];
      const walk = async (dir: string): Promise<void> => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const p = join(dir, entry.name);
          if (entry.isDirectory()) {
            await walk(p);
          } else if (p !== baked.workerBundleRef && /\.(mjs|js)$/.test(entry.name)) {
            extra.push({
              name: relative(baked.serverDir, p).replace(/\\/g, "/"),
              source: await readFile(p, "utf8"),
            });
          }
        }
      };
      await walk(baked.serverDir);
      expect(extra.length).toBeGreaterThan(0); // the split chunks the validator demanded

      const put = await putWorker(`ever-live-bake-${run}`, main, extra);
      const json = (await put.json().catch(() => ({}))) as {
        success?: boolean;
        errors?: Array<{ message?: string }>;
      };
      // 2xx = Cloudflare parsed + validated OUR baked module server-side.
      expect(put.status, JSON.stringify(json.errors ?? [])).toBeLessThan(300);
      expect(json.success).toBe(true);
    },
    LONG,
  );
});
