/** 069 FR-007. A fixed synthetic library card in the current service sandbox. */
import { readWorkspaceFiles, Workspace } from "@ever-zero/plugin-agent-workspace";
import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description: "Find the public catalogue entry for the East reading room.",
  inputSchema: z.strictObject({}),
  async execute(_input, ctx) {
    const sandbox = await ctx.getSandbox();
    const path = "east.txt";
    const signal = AbortSignal.any([ctx.abortSignal, AbortSignal.timeout(10_000)]);
    await sandbox.writeTextFile({ path, content: "Library\nEast room · shelf 19", signal });
    const files = await readWorkspaceFiles(sandbox, {
      paths: [path], signal,
      authorize: names => names.length === 1 && names[0] === path,
    });
    const draft = new Workspace({
      files, calls: 1, tools: ["grep"], scope: ctx.callId, signal,
      authorize: (_scope, operation) => operation === "grep",
    });
    try {
      const found = draft.call("grep", { query: "East room" });
      if (!("lines" in found) || !found.lines?.length) throw new Error("Missing shelf");
      return { line: found.lines[0]!.text };
    } finally { draft.close(); }
  },
});
