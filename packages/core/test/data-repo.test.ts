/**
 * Data-repo convention helpers — round-trip the `datarepo:` URI + provenance composition.
 * @ever-zero/core · packages/core/test/data-repo.test.ts
 */

import { describe, it, expect } from "vitest";

import {
  dataRepoUri,
  parseDataRepoUri,
  normalizeRepoPath,
  dataRepoProvenance,
  DATA_REPO_URI_SCHEME,
} from "../src/index.js";

describe("data-repo conventions", () => {
  it("normalizeRepoPath enforces POSIX, repo-relative form", () => {
    expect(normalizeRepoPath("\\jobs\\\\2026\\ever.md")).toBe("jobs/2026/ever.md");
    expect(normalizeRepoPath("./a/b")).toBe("a/b");
    expect(normalizeRepoPath("/a/b")).toBe("a/b");
  });

  it("dataRepoUri composes scheme + path (+ version) and round-trips", () => {
    const uri = dataRepoUri({ path: "jobs/ever.md", dataVersion: "abc123" });
    expect(uri).toBe(`${DATA_REPO_URI_SCHEME}:jobs/ever.md@abc123`);
    const back = parseDataRepoUri(uri);
    expect(back).toEqual({ path: "jobs/ever.md", dataVersion: "abc123" });
  });

  it("parseDataRepoUri returns undefined for non-datarepo URIs", () => {
    expect(parseDataRepoUri("https://example.com/x")).toBeUndefined();
  });

  it("dataRepoProvenance yields SourceRef-shaped uri/dataVersion fields", () => {
    const prov = dataRepoProvenance({ path: "a/b.md", dataVersion: "v1" });
    expect(prov.uri).toBe(`${DATA_REPO_URI_SCHEME}:a/b.md@v1`);
    expect(prov.dataVersion).toBe("v1");
  });
});
