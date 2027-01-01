/** 059 FR-006. Run only the example's local evaluation with a fresh service principal. */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const manifest = new URL(import.meta.resolve("eve/package.json"));
const { bin } = JSON.parse(readFileSync(manifest, "utf8"));
const cli = fileURLToPath(new URL(bin.eve, manifest));
const result = spawnSync(process.execPath, [
  cli, "eval", "--strict", "--skip-report", "--timeout", "120000",
], {
  cwd: new URL("../", import.meta.url),
  stdio: "inherit",
  env: {
    ...process.env,
    EVE_ROUTE_AUTH_TOKEN: randomUUID(),
    EVE_EVAL_AUTH_TOKEN: "",
    EVE_EVAL_OIDC_TOKEN: "",
    EVE_TELEMETRY_DISABLED: "1",
  },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
