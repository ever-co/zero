/** 057 FR-004. Read-only integration smoke for explicitly provisioned test stores. */
import { describe, expect, it } from "vitest";
import { openMemoryProvider, type MemoryProviderOptions } from "../../src/index.js";
import { hasCred } from "./live-creds.js";

for (const name of ["EVER_TEST_MEMORY_REDIS_URL", "EVER_TEST_MEMORY_BLOB_TOKEN"]) {
  describe.skipIf(!hasCred(name))(name, () => {
    it("lists only the test principal and reads a missing note", async () => {
      const handle = { name, resolve: async () => process.env[name] };
      const options: MemoryProviderOptions = name.endsWith("_URL")
        ? { driver: "redis", url: handle }
        : { driver: "blob", token: handle };
      const provider = await openMemoryProvider(options);
      try {
        const store = provider.forScope({
          application: "integration-tests", tenant: "test", principal: crypto.randomUUID(),
        });
        expect(await store.list()).toEqual([]);
        expect(await store.read("absent")).toBeNull();
      } finally {
        await provider.close();
      }
    }, 30_000);
  });
}
