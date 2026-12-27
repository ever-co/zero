/**
 * ops/plan — the REAL, no-infra op PLAN every ops verb prints (residual 034: 0 build/dev/deploy/
 * link/pull wired to NON-infra behavior — read repo/config, print plans). The plan is deterministic
 * and creds-free: routes from a no-model content scan, the resolved target + per-env model, the
 * env-var references in scope, and any existing immutable render.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { planRoutes, planTarget, buildOpPlan } from "../../src/ops/plan.js";
import { makeTmpDir, rmTmpDir } from "../fakes.js";

async function seedContent(dir: string): Promise<void> {
  await fs.mkdir(path.join(dir, "content", "blog"), { recursive: true });
  await fs.writeFile(path.join(dir, "content", "index.md"), "# home", "utf8");
  await fs.writeFile(path.join(dir, "content", "about.md"), "# about", "utf8");
  await fs.writeFile(path.join(dir, "content", "blog", "first.md"), "# first", "utf8");
  // a non-content file is ignored by the scan.
  await fs.writeFile(path.join(dir, "content", "ignore.png"), "x", "utf8");
}

describe("ops/plan — deterministic no-infra plans (034)", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await makeTmpDir();
  });
  afterEach(async () => {
    await rmTmpDir(dir);
  });

  it("scans content into routes, deterministically ordered, index.* → parent route", async () => {
    await seedContent(dir);
    const routes = await planRoutes(dir);
    const paths = routes.map((r) => r.route);
    expect(paths).toEqual(["/", "/about", "/blog/first"]); // sorted; index.md → "/".
  });

  it("carries the content-root dir + content-relative source so the on-disk path resolves (BUG 2)", async () => {
    await seedContent(dir);
    const routes = await planRoutes(dir);
    const home = routes.find((r) => r.route === "/")!;
    // `source` is RELATIVE to its content root, and `dir` names that root — so the real file is
    // `<cwd>/<dir>/<source>` (a reader joining `<cwd>/<source>` would miss it; the BUG 2 root cause).
    expect(home.source).toBe("index.md");
    expect(home.dir).toBe("content");
    const nested = routes.find((r) => r.route === "/blog/first")!;
    expect(nested.source).toBe("blog/first.md");
    expect(nested.dir).toBe("content");
  });

  it("returns no routes for a repo with no content roots (degrades, never throws)", async () => {
    const routes = await planRoutes(dir);
    expect(routes).toEqual([]);
  });

  it("planTarget reads the declarative ever.yml selection (target or link.target)", () => {
    expect(planTarget({ target: "deploy-vercel" })).toBe("deploy-vercel");
    expect(planTarget({ link: { target: "deploy-node" } })).toBe("deploy-node");
    expect(planTarget({})).toBeNull();
  });

  it("buildOpPlan assembles routes + target + model + env refs for an environment", async () => {
    await seedContent(dir);
    await fs.writeFile(
      path.join(dir, "ever.yml"),
      [
        "target: deploy-vercel",
        "environments:",
        "  production:",
        "    model: ever-provider-ai-sdk",
        "    env:",
        "      DATABASE_URL: '@db-url'",
      ].join("\n"),
      "utf8",
    );
    const plan = await buildOpPlan(dir, "deploy", "production");
    expect(plan.phase).toBe("deploy");
    expect(plan.routes.map((r) => r.route)).toEqual(["/", "/about", "/blog/first"]);
    expect(plan.target).toBe("deploy-vercel");
    expect(plan.model).toBe("ever-provider-ai-sdk");
    expect(plan.env["DATABASE_URL"]).toBe("@db-url"); // a reference by name (Principle 9).
    expect(plan.existingRender).toBeNull(); // no ever.output/ manifest seeded.
  });
});
