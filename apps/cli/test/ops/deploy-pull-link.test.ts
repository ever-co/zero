/**
 * `DeployOps.pull()` and `DeployOps.link()` now EXECUTE the LOCAL half (re-audit #3/#4): `pull` merges
 * the hosted project settings into ever.yml as a reviewable data diff (local values win, env refs by
 * NAME — Principle 9), and `link` writes the `link:` binding block. The LIVE hosted fetch / auto-resolve
 * stays env-gated (a wired `HostedSettingsSource` / login token). These tests assert REAL on-disk
 * behavior: they run `pull`/`link` and read ever.yml back.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { parse as parseYaml } from "yaml";
import {
  DeployOps,
  mergeHostedSettings,
  type HostedProjectSettings,
  type HostedSettingsSource,
} from "../../src/ops/deploy-ops.js";
import { makeFakeDeployTarget } from "../fixtures/034/fake-deploy-target.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

/** Read ever.yml back as a parsed object. */
async function readYml(dir: string): Promise<Record<string, unknown>> {
  return parseYaml(await fs.readFile(path.join(dir, "ever.yml"), "utf8")) as Record<string, unknown>;
}

/** A creds-free local hosted-settings source returning a canned project view. */
function fakeHosted(settings: HostedProjectSettings | null): HostedSettingsSource {
  return { fetch: async () => settings };
}

describe("DeployOps.pull() — EXECUTES the local merge of hosted settings into ever.yml (#3)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("merges the hosted link + env REFERENCES into ever.yml (by name, Principle 9)", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "plugins: []\n", "utf8");
    const hosted: HostedProjectSettings = {
      link: { project: "proj_hosted", target: "deploy-vercel" },
      env: { GLOBAL_TOKEN: "@global-token" },
      environments: { production: { env: { DATABASE_URL: "@db-url" } } },
    };
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget(), hostedSettings: fakeHosted(hosted) });
    await ops.pull("production");

    const doc = await readYml(dir);
    expect(doc["link"]).toEqual({ project: "proj_hosted", target: "deploy-vercel" });
    expect(doc["env"]).toEqual({ GLOBAL_TOKEN: "@global-token" });
    // production scope was pulled; refs are by NAME, never literal values (Principle 9).
    const envs = doc["environments"] as Record<string, { env: Record<string, string> }>;
    expect(envs["production"].env["DATABASE_URL"]).toBe("@db-url");
  });

  it("LOCAL values WIN on a conflict — pull never clobbers a local override", async () => {
    await fs.writeFile(
      path.join(dir, "ever.yml"),
      ["env:", "  TOKEN: '@local-token'", "link:", "  project: proj_local", ""].join("\n"),
      "utf8",
    );
    const hosted: HostedProjectSettings = {
      link: { project: "proj_hosted", target: "deploy-vercel" },
      env: { TOKEN: "@hosted-token", EXTRA: "@extra" },
    };
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget(), hostedSettings: fakeHosted(hosted) });
    await ops.pull();

    const doc = await readYml(dir);
    // local TOKEN reference is preserved; the hosted-only EXTRA is added; local project wins, hosted
    // target fills the gap.
    expect((doc["env"] as Record<string, string>)["TOKEN"]).toBe("@local-token");
    expect((doc["env"] as Record<string, string>)["EXTRA"]).toBe("@extra");
    expect(doc["link"]).toEqual({ project: "proj_local", target: "deploy-vercel" });
  });

  it("only the requested env scope is pulled when an env is given", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "plugins: []\n", "utf8");
    const hosted: HostedProjectSettings = {
      environments: {
        production: { env: { PROD_ONLY: "@prod" } },
        preview: { env: { PREVIEW_ONLY: "@preview" } },
      },
    };
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget(), hostedSettings: fakeHosted(hosted) });
    await ops.pull("production");

    const envs = (await readYml(dir))["environments"] as Record<string, { env?: Record<string, string> }>;
    expect(envs["production"].env!["PROD_ONLY"]).toBe("@prod");
    expect(envs["preview"]).toBeUndefined(); // the preview scope was NOT pulled.
  });

  it("with NO hosted source wired, pull is a deterministic LOCAL reconcile (content unchanged)", async () => {
    const yml = ["link:", "  project: proj_1", "env:", "  A: '@a'", ""].join("\n");
    await fs.writeFile(path.join(dir, "ever.yml"), yml, "utf8");
    const before = await readYml(dir);
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget() }); // no hostedSettings.
    await ops.pull("production");
    expect(await readYml(dir)).toEqual(before); // reconciled, but no hosted data → content identical.
  });

  it("REJECTS a hosted literal secret VALUE (Principle 9) rather than inlining it", async () => {
    await fs.writeFile(path.join(dir, "ever.yml"), "plugins: []\n", "utf8");
    const literal = "sk-" + "x".repeat(60);
    const ops = new DeployOps({
      cwd: dir,
      target: makeFakeDeployTarget(),
      hostedSettings: fakeHosted({ env: { LEAK: literal } }),
    });
    await expect(ops.pull()).rejects.toThrow(/reference by name|Principle 9/i);
  });
});

describe("mergeHostedSettings — the pure local-merge primitive (#3)", () => {
  it("is pure: returns a new doc and does not mutate the input", () => {
    const doc = { env: { A: "@a" } };
    const out = mergeHostedSettings(doc, { env: { B: "@b" } });
    expect(out).not.toBe(doc);
    expect(doc).toEqual({ env: { A: "@a" } }); // input untouched.
    expect(out.env).toEqual({ A: "@a", B: "@b" });
  });

  it("null hosted settings reconciles the doc unchanged", () => {
    const doc = { env: { A: "@a" }, link: { project: "p" } };
    expect(mergeHostedSettings(doc, null)).toEqual(doc);
  });
});

describe("DeployOps.link() — EXECUTES the local binding write into ever.yml (#4)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
    await fs.writeFile(path.join(dir, "ever.yml"), "plugins: []\n", "utf8");
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("writes the project + target binding to ever.yml's link: block", async () => {
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget() });
    const written = await ops.link({ project: "proj_abc", target: "deploy-vercel" });
    expect(written).toEqual({ project: "proj_abc", target: "deploy-vercel" });
    expect((await readYml(dir))["link"]).toEqual({ project: "proj_abc", target: "deploy-vercel" });
  });

  it("a partial re-link keeps prior fields (idempotent, no clobber)", async () => {
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget() });
    await ops.link({ project: "proj_abc", target: "deploy-vercel" });
    // re-link with ONLY a new target — the prior project is preserved.
    const written = await ops.link({ target: "deploy-self-host" });
    expect(written).toEqual({ project: "proj_abc", target: "deploy-self-host" });
    expect((await readYml(dir))["link"]).toEqual({ project: "proj_abc", target: "deploy-self-host" });
  });

  it("the NO-FLAG path performs the local binding write (preserving any prior binding)", async () => {
    await fs.writeFile(
      path.join(dir, "ever.yml"),
      ["plugins: []", "link:", "  project: proj_prior", ""].join("\n"),
      "utf8",
    );
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget() });
    // no binding argument → the prior binding is preserved (the local write is still real).
    const written = await ops.link();
    expect(written).toEqual({ project: "proj_prior" });
    expect((await readYml(dir))["link"]).toEqual({ project: "proj_prior" });
  });

  it("no-flag + no prior binding writes an empty (pending-resolution) link block", async () => {
    const ops = new DeployOps({ cwd: dir, target: makeFakeDeployTarget() });
    const written = await ops.link();
    expect(written).toEqual({}); // nothing bound — the live hosted auto-resolve stays env-gated.
    expect((await readYml(dir))["link"]).toEqual({});
  });
});
