/** Read only a dedicated test bank seeded with the documented synthetic note. */
import { expect, it } from "vitest";
import { hasCred } from "../../../../apps/cli/test/live/creds.js";
import { createRecall } from "../src/index.js";

const key = "EVER_TEST_HINDSIGHT_READ_KEY";
it.skipIf(!hasCred(key))("recalls a pre-indexed synthetic note", async () => {
  const recall = createRecall({
    scope: { application: "integration-tests", tenant: "test", principal: "reader" },
    source: { kind: "hindsight", secret: () => process.env[key] },
    timeoutMs: 20000,
    allow: () => true,
  });
  const result = await recall.search({ query: "What tea does the reader prefer?" });
  expect(result.some(hit => /oolong/i.test(hit.text))).toBe(true);
}, 30000);
