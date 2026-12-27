/**
 * Vitest setup (every CLI test file): isolate the hosted verbs from the operator's machine.
 *
 * `0 login`/`whoami`/`link`/`pull` read the Ever One key from `EVER_ONE_TOKEN` or the stored login
 * under `EVER_CONFIG_DIR | ~/.ever`. A test must never read a developer's real key, write to their
 * real credential store, or call a real host — so each worker gets its own temp config dir and the
 * Ever One env vars are cleared. A test that wants a session injects a memory store + fake fetch.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "ever-cli-test-config-"));
process.env["EVER_CONFIG_DIR"] = dir;
// Vitest ends its workers with a kill (no `exit` event), so remove the dir when the file's tests end.
afterAll(() => rmSync(dir, { recursive: true, force: true }));
delete process.env["EVER_ONE_TOKEN"];
delete process.env["EVER_ONE_HOST"];
