/** 064. The installed memory hook reads one synthetic, private index. */
import { scopedMemory } from "@ever-zero/plugin-runtime-eve/memory";
import type { ScopedNote } from "@ever-zero/plugin-recall";

const notes: readonly ScopedNote[] = [{
  scope: { application: "guide-local-books", tenant: "local", principal: "reader" },
  id: "reader-only", text: "Preferred reference format is magnified print.",
}];

export default scopedMemory({
  application: "guide-local-books", slot: "books",
  async identify({ auth }) {
    const identity = auth.current;
    if (identity?.authenticator !== "host" || identity.principalType !== "user") return;
    return { tenant: "local", principal: identity.principalId };
  },
  query({ turn }) {
    if (JSON.stringify(turn.input).includes("recall-format")) return { query: "reference format", limit: 1 };
  },
  async lookup(owner) {
    return {
      source: { kind: "lexical", notes },
      allow: scope => scope.principal === owner.principal && scope.tenant === "local",
    };
  },
});
