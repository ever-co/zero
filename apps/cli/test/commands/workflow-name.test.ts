/**
 * isSafeWorkflowName — the `0 workflow <name>` path-traversal guard (FR-018). A name addresses a
 * single file under .ever/workflows/; path separators and `..` traversal are rejected so a crafted
 * name can never read outside the workflows dir (a one-shot verb must stay confined).
 */

import { describe, expect, it } from "vitest";
import { isSafeWorkflowName } from "../../src/commands/workflow.js";

describe("isSafeWorkflowName — confine workflow reads to .ever/workflows/", () => {
  it.each(["nightly-refresh", "deploy", "learn_then_eval", "v2.routine", "A1"])(
    "accepts the plain name %s",
    (name) => {
      expect(isSafeWorkflowName(name)).toBe(true);
    },
  );

  it.each([
    "../secrets",
    "..",
    ".",
    "",
    "a/b",
    "a\\b",
    "/etc/passwd",
    "foo/../bar",
    "name with space",
    "weird$name",
  ])("rejects the unsafe name %j", (name) => {
    expect(isSafeWorkflowName(name)).toBe(false);
  });
});
