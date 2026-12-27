/**
 * @ever-zero/core · onramp/config-names.ts — the PURE config-name error contract (§13.1, FR-020/FR-021).
 *
 * The two typed failures the config-name resolver raises — `DuplicateConfigError` (two accepted
 * names coexist, FR-021) and `RootConfigCollisionError` (a bare `.ever` *file* at the repo root
 * would collide with the `.ever/` directory, FR-020) — promoted here from
 * `apps/create-ever-zero/src/onramp/config-names.ts` so every on-ramp throws + catches the SAME error
 * types (plan D10). `create-ever-zero` re-exports them, so `instanceof` checks remain byte-identical.
 *
 * PURE error classes — NO filesystem IO. The resolver that READS a directory listing
 * (`resolveFolderConfig`) stays in `apps/create-ever-zero`, where the filesystem dependency belongs:
 * @ever-zero/core is IO-free by design (Constitution Principle 8). The accepted-name constants
 * (`ACCEPTED_CONFIG_NAMES` / `ROOT_CONFIG_NAME`) live alongside in `./contract.js`.
 */

import { ROOT_CONFIG_NAME } from "./contract.js";

/** Thrown when a folder contains more than one accepted config name (FR-021; §13.1). */
export class DuplicateConfigError extends Error {
  constructor(
    public readonly folder: string,
    public readonly names: string[],
  ) {
    super(
      `Multiple accepted config names in "${folder}": ${names.join(", ")}. ` +
        `Ever Zero fails fast rather than guessing (FR-021, §13.1).`,
    );
    this.name = "DuplicateConfigError";
  }
}

/** Thrown when a config name appears at the repo root that would collide with `.ever/` (FR-020). */
export class RootConfigCollisionError extends Error {
  constructor(public override readonly name: string) {
    super(
      `"${name}" cannot be a config file at the repo root — it collides with the .ever/ directory. ` +
        `Use "${ROOT_CONFIG_NAME}" (FR-020, §13.1).`,
    );
    this.name = "RootConfigCollisionError";
  }
}
