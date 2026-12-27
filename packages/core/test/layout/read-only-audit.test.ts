/**
 * T050 — final READ-ONLY audit of the layout recognizer: recognition can never "convert" a repo
 * (036-agent-layout-recognition; FR-002, FR-013; Constitution Principle 1).
 * @ever-zero/core · packages/core/test/layout/read-only-audit.test.ts
 *
 * This is the standing guardrail that locks in the non-destructive invariant at the SOURCE level,
 * complementing the runtime before/after directory-hash invariant in `non-destructive.test.ts`
 * (T011, asserted present below). It asserts two things over the `onramp/layout/*` surface:
 *
 *   1. No source file CALLS a filesystem write/move/rename/delete API at recognition time — i.e.
 *      the layout subtree contains no `writeFile`/`rename`/`unlink`/`rm`/`rmdir`/`mkdir`/`appendFile`/
 *      `copyFile`/`createWriteStream` call (mentions of these tokens inside JSDoc that DOCUMENT the
 *      prohibition are stripped before scanning, so the audit measures behavior, not documentation).
 *   2. The injected `LayoutFsReader` interface exposes ONLY read operations (no write op), so the
 *      recognizer is read-only BY CONSTRUCTION (it has no write capability handed to it).
 *
 * Pure / offline / creds-free: it reads the layout source files off disk as text and scans them.
 */

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const LAYOUT_SRC = join(HERE, "..", "..", "src", "onramp", "layout");

/** Every `*.ts` source file under `onramp/layout/` (the public layout surface). */
function layoutSourceFiles(): string[] {
  return readdirSync(LAYOUT_SRC)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => join(LAYOUT_SRC, name));
}

/**
 * Strip block comments, line comments, and string/template literals from TS source so the audit
 * scans only EXECUTABLE code — JSDoc that documents the read-only prohibition (e.g. "no write/
 * rename/delete") must not register as a write-API call.
 */
function executableCode(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ") // block comments (incl. JSDoc)
    .replace(/\/\/[^\n]*/g, " ") // line comments
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, "``") // template literals
    .replace(/"(?:\\.|[^"\\])*"/g, '""') // double-quoted strings
    .replace(/'(?:\\.|[^'\\])*'/g, "''"); // single-quoted strings
}

// Filesystem write/move/rename/delete APIs that must NEVER be CALLED during recognition. Matched as
// a method/function CALL (`name(`) in executable code only, so a property/type name or doc mention
// does not trip the audit.
const WRITE_API_CALL_RE =
  /\b(writeFile|writeFileSync|appendFile|appendFileSync|rename|renameSync|unlink|unlinkSync|rmdir|rmdirSync|rm|rmSync|mkdir|mkdirSync|copyFile|copyFileSync|createWriteStream|truncate|truncateSync|chmod|chmodSync|symlink|symlinkSync)\s*\(/g;

describe("T050 · the layout recognizer is read-only — it can never convert a repo", () => {
  const files = layoutSourceFiles();

  it("there is at least one layout source file to audit", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("no layout source CALLS a filesystem write/move/rename/delete API (executable code only)", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const code = executableCode(readFileSync(file, "utf8"));
      for (const match of code.matchAll(WRITE_API_CALL_RE)) {
        offenders.push(`${file}: calls write API "${match[1]}("`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the injected LayoutFsReader exposes ONLY read operations (read-only by construction)", () => {
    const recognize = readFileSync(join(LAYOUT_SRC, "recognize.ts"), "utf8");
    // The reader interface declares exactly the four read ops; it must declare no write op.
    expect(recognize).toMatch(/interface LayoutFsReader/);
    for (const readOp of ["exists", "stat", "readDir", "readFile"]) {
      expect(recognize).toContain(readOp);
    }
    // Extract the LayoutFsReader interface body and assert no write-op member names appear in it.
    const body = recognize.match(/interface LayoutFsReader\s*\{([\s\S]*?)\n\}/);
    expect(body).not.toBeNull();
    const members = executableCode(body![1] ?? "");
    for (const writeOp of ["write", "rename", "unlink", "remove", "delete", "move", "mkdir"]) {
      expect(members.toLowerCase()).not.toContain(writeOp);
    }
  });

  it("the before/after directory-hash invariant (T011) is part of the suite", () => {
    const nonDestructive = join(HERE, "non-destructive.test.ts");
    const text = readFileSync(nonDestructive, "utf8");
    // The hash-based non-destructive guarantee must exist as a sibling test (the runtime witness).
    expect(text).toMatch(/hashTree|before.*after|sha256|createHash/i);
  });
});
